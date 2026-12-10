(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const esc = (value) =>
    String(value ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  const fmt = (value, digits = 2) =>
    Number.isFinite(value)
      ? value.toLocaleString("en-US", {
          minimumFractionDigits: digits,
          maximumFractionDigits: digits,
        })
      : "—";
  const pct = (value) => (Number.isFinite(value) ? fmt(value) + "%" : "—");
  const bp = (value) => (Number.isFinite(value) ? fmt(value, 1) + " bp" : "—");
  const signed = (value, digits = 0) =>
    Number.isFinite(value)
      ? (value > 0 ? "+" : value < 0 ? "−" : "") + fmt(Math.abs(value), digits)
      : "—";
  const quarter = (period) =>
    /^\d{4}Q[1-4]$/.test(period)
      ? "Q" + period.slice(-1) + " " + period.slice(0, 4)
      : period || "—";
  const qIndex = (p) =>
    /^\d{4}Q[1-4]$/.test(p)
      ? Number(p.slice(0, 4)) * 4 + Number(p.slice(-1)) - 1
      : null;
  const date = (dateString) => {
    if (!dateString) return "";
    const d = new Date(String(dateString).slice(0, 10) + "T12:00:00Z");
    return Number.isNaN(d.getTime())
      ? ""
      : d.toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
          timeZone: "UTC",
        });
  };
  const url = (raw) => {
    try {
      const u = new URL(raw);
      return ["https:", "http:"].includes(u.protocol) ? esc(u.href) : "";
    } catch {
      return "";
    }
  };
  const link = (href, label) =>
    url(href)
      ? '<a href="' +
        url(href) +
        '" target="_blank" rel="noopener noreferrer">' +
        esc(label) +
        "</a>"
      : esc(label);
  const money = (millions) =>
    Number.isFinite(millions)
      ? (millions < 0 ? "−" : "") +
        "$" +
        (Math.abs(millions) >= 1000
          ? fmt(Math.abs(millions) / 1000, 2) + "B"
          : fmt(Math.abs(millions), 1) + "M")
      : "—";
  const ordered = (rows) =>
    [...(rows || [])]
      .filter((r) => r && qIndex(r.period) !== null)
      .sort((a, b) => a.period.localeCompare(b.period));
  const last = (rows) => rows[rows.length - 1];
  const bankName = (bank) =>
    bank.id === "sofi" ? "SoFi" : bank.id === "happen" ? "Happen" : bank.name;
  const series = {
    max: {
      key: "maxDepositRate",
      label: "Maximum deposit rate",
      color: "#3058b6",
    },
    dep: {
      key: "depositRate",
      label: "Average deposit cost",
      color: "#a34e24",
      dash: true,
    },
    yield: { key: "assetYield", label: "Asset yield", color: "#3c6899" },
    nim: { key: "nim", label: "Net interest margin", color: "#3058b6" },
    sofr: { key: "sofr", label: "SOFR", color: "#3058b6" },
    two: {
      key: "twoYear",
      label: "2-year Treasury",
      color: "#a34e24",
      dash: true,
    },
  };
  let data,
    selected,
    peerQuote = null,
    matchingPeers = false,
    useCaseQuarter = false,
    marketHistory = false,
    dataMode = "Saved data",
    result = null;
  const targets = new Map();
  const customPeers = new Set();
  const groupNames = {
    largest: "10 largest by consolidated assets · Q3 2026",
    consumer: "Selected consumer lenders",
  };

  function getBank() {
    return data.banks.find((b) => b.id === selected);
  }
  function pricingBank() {
    const bank = getBank();
    if (!useCaseQuarter || !peerQuote || bank?.id !== "sofi") return bank;
    return {...bank, quarters: bank.quarters.filter(row => row.period <= peerQuote.period)};
  }
  function table(headers, rows, caption) {
    if (!rows.length) return "";
    return (
      '<div class="scroll-table"><table><caption class="sr-only">' +
      esc(caption) +
      "</caption><thead><tr>" +
      headers.map((h) => '<th scope="col">' + esc(h) + "</th>").join("") +
      "</tr></thead><tbody>" +
      rows
        .map(
          (row) =>
            "<tr>" +
            row
              .map((cell, i) =>
                i
                  ? "<td>" + cell + "</td>"
                  : '<th scope="row">' + cell + "</th>",
              )
              .join("") +
            "</tr>",
        )
        .join("") +
      "</tbody></table></div>"
    );
  }
  function details(label, content) {
    return (
      "<details><summary>" + esc(label) + "</summary>" + content + "</details>"
    );
  }
  function quarterAxis(first, last, xAt, height) {
    const q = index => "Q" + (index % 4 + 1);
    const year = index => Math.floor(index / 4);
    const label = (position, baseline, value, style) =>
      `<text class="${style}" x="${position}" y="${baseline}" text-anchor="middle">${value}</text>`;
    const full = index => label(xAt(index), height - 13, q(index) + " " + year(index), "period-tick");
    if (first === last) return full(first);

    const spacing = (xAt(last) - xAt(first)) / (last - first);
    const ticks = [];
    if (spacing >= 42) {
      for (let index = first; index <= last; index++) {
        ticks.push(label(xAt(index), height - 23, q(index), "period-tick"));
      }
      for (let y = year(first); y <= year(last); y++) {
        const start = Math.max(first, 4 * y);
        const end = Math.min(last, 4 * y + 3);
        ticks.push(label((xAt(start) + xAt(end)) / 2, height - 6, y, "year-tick"));
      }
    } else {
      // Use calendar-aligned ticks and reserve room for both endpoints.
      const labelSpace = 78;
      const stride = spacing * 2 >= labelSpace ? 2 : 4 * Math.ceil(labelSpace / (4 * spacing));
      ticks.push(full(first));
      for (let index = Math.ceil((first + 1) / stride) * stride; index < last; index += stride) {
        if (xAt(index) - xAt(first) >= labelSpace && xAt(last) - xAt(index) >= labelSpace) {
          ticks.push(full(index));
        }
      }
      ticks.push(full(last));
    }
    return ticks.join("");
  }

  function chart(el, rows, fields, title, extra = []) {
    if (!rows.length || !fields.length) {
      el.innerHTML = '<p class="empty">No matched observations available.</p>';
      return;
    }
    const width = Math.max(
      280,
      Math.floor(el.clientWidth - (el.clientWidth < 620 ? 22 : 46)),
    );
    const height = width < 500 ? 190 : 204,
      left = 46,
      right = 36,
      top = 19,
      bottom = 43;
    const ys = rows
      .flatMap((r) => fields.map((f) => r[f.key]))
      .filter(Number.isFinite);
    if (!ys.length) {
      el.innerHTML =
        '<p class="empty">No reported rate observations are available.</p>';
      return;
    }
    const min = Math.min(...ys),
      max = Math.max(...ys);
    const step0 = Math.max(0.3, (max - min) * 1.14) / 4;
    const exp = Math.pow(10, Math.floor(Math.log10(step0))),
      step = [1, 2, 2.5, 5, 10].map((x) => x * exp).find((x) => x >= step0);
    const low = Math.floor((min - step * 0.12) / step) * step,
      high = Math.ceil((max + step * 0.12) / step) * step;
    const firstQuarter = qIndex(rows[0].period);
    const lastQuarter = qIndex(last(rows).period);
    const xAt = index => left + (lastQuarter === firstQuarter ? 0.5 :
      (index - firstQuarter) / (lastQuarter - firstQuarter)) * (width - left - right);
    const x = i => xAt(qIndex(rows[i].period));
    const y = (val) =>
      top + ((high - val) / (high - low)) * (height - top - bottom);
    const grid = [];
    for (let tick = low; tick <= high + step * 0.01; tick += step)
      grid.push(
        '<line class="gridline" x1="' +
          left +
          '" x2="' +
          (width - right) +
          '" y1="' +
          y(tick) +
          '" y2="' +
          y(tick) +
          '"/><text x="' +
          (left - 8) +
          '" y="' +
          (y(tick) + 4) +
          '" text-anchor="end">' +
          fmt(
            Math.abs(tick) < 0.00001 ? 0 : tick,
            Math.abs(step - Math.round(step)) < 0.00001
              ? 0
              : Math.abs(step * 10 - Math.round(step * 10)) < 0.00001
                ? 1
                : 2,
          ) +
          "%</text>",
      );
    const labels = quarterAxis(firstQuarter, lastQuarter, xAt, height);
    const lineGroups = fields
      .map((f) => {
        let segments = "",
          dots = "",
          prev = null;
        rows.forEach((r, i) => {
          if (!Number.isFinite(r[f.key])) {
            prev = null;
            return;
          }
          const continuous = prev !== null && qIndex(r.period) - prev === 1;
          segments +=
            (continuous ? "L" : "M") +
            x(i).toFixed(1) +
            "," +
            y(r[f.key]).toFixed(1) +
            " ";
          dots +=
            '<circle aria-hidden="true" cx="' +
            x(i) +
            '" cy="' +
            y(r[f.key]) +
            '" r="' +
            (rows.length < 6 ? 3.6 : 2.3) +
            '" stroke="' +
            f.color +
            '" fill="white" stroke-width="1.8"><title>' +
            esc(f.label + " · " + quarter(r.period) + " · " + pct(r[f.key])) +
            "</title></circle>";
          prev = qIndex(r.period);
        });
        return (
          '<path class="data-line" d="' +
          segments +
          '" stroke="' +
          f.color +
          '" ' +
          (f.dash ? 'stroke-dasharray="6 4"' : "") +
          "/>" +
          dots
        );
      })
      .join("");
    const legend = fields
      .map(
        (f) =>
          '<span><i aria-hidden="true" class="' +
          (f.dash ? "dash" : "") +
          '" style="--stroke:' +
          f.color +
          '"></i>' +
          esc(f.label) +
          "</span>",
      )
      .join("");
    el.innerHTML =
      '<div class="legend">' +
      legend +
      '</div><svg class="plot" viewBox="0 0 ' +
      width +
      " " +
      height +
      '" role="img" aria-label="' +
      esc(title) +
      '. Exact values follow in the data table."><title>' +
      esc(title) +
      "</title>" +
      grid.join("") +
      labels +
      lineGroups +
      "</svg>" +
      details(
        "View chart data",
        table(
          [
            "Quarter",
            ...fields.map((f) => f.label),
            ...extra.map((f) => f.label),
          ],
          rows.map((r) => [
            esc(quarter(r.period)),
            ...fields.map((f) => pct(r[f.key])),
            ...extra.map((f) => f.format(r[f.key])),
          ]),
          title,
        ),
      );
  }

  function showMarketReference() {
    const latest = data.markets?.latest || {};
    const rows = [
      ["sofr", "SOFR"],
      ["twoYear", "2-year Treasury"],
    ]
      .map(([key, label]) => {
        const v = latest[key];
        return (
          '<div class="quote"><div><b>' +
          link(data.markets?.sources?.[key], label) +
          "</b><small>" +
          esc(date(v?.date) || "No observation") +
          "</small></div><strong>" +
          pct(v?.value) +
          "</strong></div>"
        );
      })
      .join("");
    const period = last(ordered(getBank()?.quarters))?.period;
    const base = data.markets?.quarters?.find((r) => r.period === period);
    const comparable =
      base &&
      ["sofr", "twoYear"].every(
        (k) => Number.isFinite(latest[k]?.value) && Number.isFinite(base[k]),
      );
    const change = comparable
      ? '<p class="market-delta">Since the ' +
        esc(quarter(period)) +
        " averages, SOFR has moved <b>" +
        signed((latest.sofr.value - base.sofr) * 100) +
        " bp</b> and the Treasury yield <b>" +
        signed((latest.twoYear.value - base.twoYear) * 100) +
        " bp</b>.</p>"
      : "";
    $("live-market").innerHTML = rows + change;
    const recent = ordered(data.markets?.quarters).slice(-8);
    chart($("market-trend"), recent, [series.sofr, series.two], "Quarterly average SOFR and two-year Treasury yield");
  }
  function updatePeerChoices() {
    const custom = $("peer-group").value === "custom";
    $("custom-peers").hidden = !custom;
    if (!custom) return;
    $("peer-options").innerHTML = data.banks
      .filter((bank) => bank.id !== selected)
      .map((bank) =>
        '<label><input type="checkbox" value="' + esc(bank.id) + '"' +
        (customPeers.has(bank.id) ? " checked" : "") + ">" +
        esc(bankName(bank)) + "</label>"
      ).join("");
  }

  function showPeers() {
    const bank = getBank();
    const group = $("peer-group").value;
    const peers = data.banks.filter((other) => other.id !== bank.id && (
      group === "all" || (group === "custom" ? customPeers.has(other.id) : other.peerGroup === group)
    ));
    const count = peers.length;
    const latest = ordered(bank.quarters).filter((row) => Number.isFinite(row.depositRate)).reverse();
    const byPeriod = peers.map((peer) => new Map(peer.quarters
      .filter((row) => Number.isFinite(row.depositRate))
      .map((row) => [row.period, row])));
    const common = latest.find((row) => byPeriod.every((history) => history.has(row.period)));
    const bankRow = common || latest[0];
    const countText = count + (count === 1 ? " peer" : " peers");
    $("bank-rate-label").textContent = bankName(bank) + " deposit rate";
    $("bank-rate").textContent = pct(bankRow?.depositRate);
    $("peer-average-label").textContent = "Peer average · " + countText;
    $("peer-period").textContent = common && count ? quarter(common.period) :
      (bankRow ? bankName(bank) + " · " + quarter(bankRow.period) : "");
    if (!count || !common) {
      peerQuote = null;
      $("peer-average").textContent = "—";
      $("peer-gap").textContent = "—";
      $("peer-context").textContent = !count ?
        "Select at least one other bank to calculate a peer average." :
        "These banks have no shared quarter with a deposit rate for every member.";
      $("peer-disclosure").hidden = true;
      $("peer-table").replaceChildren();
      return;
    }
    const rows = byPeriod.map((history) => history.get(common.period));
    const average = rows.reduce((sum, row) => sum + row.depositRate, 0) / count;
    const peerLabel = count === 1 ? bankName(peers[0]) :
      "The " + count + (group === "consumer" ? " consumer-lender peers" :
        group === "largest" ? " large-bank peers" : " selected peers");
    peerQuote = { average, period: common.period, count, label: peerLabel };
    $("peer-average").textContent = pct(average);
    const gapBp = Math.round((common.depositRate - average) * 100);
    $("peer-gap").textContent = signed(gapBp) + " bp";
    const scope = group === "largest" ? "The largest-bank group is ranked by Q3 2026 consolidated assets. " : "";
    const timing = common.period !== latest[0].period ?
      "The latest quarter shared by all selected banks is " + quarter(common.period) + ". " : "";
    $("peer-context").innerHTML = esc(timing + scope) +
      "Each peer has equal weight. Rates are annualized averages on interest-bearing deposits. " +
      link(common.source, bankName(bank) + " filing");
    $("peer-count").textContent = "See " + countText + " and " + (count === 1 ? "its rate" : "their rates");
    $("peer-table").innerHTML = table(["Peer", "Deposit rate", "Source"], peers.map((peer, index) => [
      esc(bankName(peer)), pct(rows[index].depositRate), link(rows[index].source, "SEC filing"),
    ]), "Peer rates for " + quarter(common.period));
    $("peer-disclosure").hidden = false;
  }

  function history() {
    const bank = getBank(),
      rows = ordered(bank.quarters),
      name = bankName(bank);
    $("show-bank").setAttribute("aria-pressed", String(!marketHistory));
    $("show-market").setAttribute("aria-pressed", String(marketHistory));
    const historyNote = rows.some((row) => row.method === "Calculated Q4")
      ? " Some fourth quarters are calculated from annual and interim filings." : "";
    if (marketHistory) {
      const filingByQuarter = new Map(rows.map((r) => [r.period, r]));
      const mr = ordered(data.markets?.quarters)
        .filter(
          (r) =>
            filingByQuarter.has(r.period) &&
            (Number.isFinite(r.sofr) || Number.isFinite(r.twoYear)),
        )
        .map((r) => ({
          ...r,
          depositRate: filingByQuarter.get(r.period).depositRate,
        }));
      $("history-summary").textContent =
        "Compare " +
        name +
        "’s deposit cost with quarterly average SOFR (overnight secured borrowing) and the two-year Treasury yield. Each point uses the same quarter for the bank and both benchmarks." + historyNote;
      chart(
        $("history-figure"),
        mr,
        [
          {
            ...series.dep,
            label: name + " deposit cost",
            color: "#25344e",
            dash: false,
          },
          { ...series.sofr, color: "#3c6899" },
          series.two,
        ],
        name + " deposit cost and market benchmark rates",
      );
    } else {
      $("history-summary").textContent =
        name +
        "’s annualized rates by quarter. Asset yield measures interest earned per dollar of earning assets. Net interest margin also accounts for the cost of funding those assets." + historyNote;
      chart(
        $("history-figure"),
        rows,
        [series.yield, series.nim, series.dep],
        name + " quarterly results",
      );
    }
  }
  const backtests = new Map();
  const winnerLabels = {model: "Rate model", baseline: "No-change benchmark", tie: "Tie"};
  const testWindow = v => v.sampleCount
    ? quarter(v.rows[0].period) + " – " + quarter(last(v.rows).period) : "—";

  function updateBacktests() {
    backtests.clear();
    const rows = [];
    const groups = {model: [], baseline: [], tie: []};
    for (const bank of data.banks) {
      const v = window.PricingModel.backtest(bank, data.markets);
      backtests.set(bank.id, v);
      if (v.sampleCount) groups[v.winner].push({name: bankName(bank), test: v});
      rows.push([esc(bankName(bank)), esc(testWindow(v)), v.sampleCount, bp(v.maeBp),
        bp(v.baselineMaeBp), v.sampleCount ? signed(v.maeBp - v.baselineMaeBp, 1) + " bp" : "—",
        winnerLabels[v.winner] || "Insufficient data"]);
    }
    const scored = [...backtests.values()].filter(v => v.sampleCount);
    const modelWins = groups.model.length;
    const baselineWins = groups.baseline.length;
    const ties = groups.tie.length;
    const scoreRows = [];
    const groupLabels = {model: "Rate model closer", baseline: "Benchmark closer", tie: "Equal error"};
    for (const [key, group] of Object.entries(groups)) {
      if (!group.length) continue;
      const modelMean = group.reduce((sum, bank) => sum + bank.test.maeBp, 0) / group.length;
      const priorMean = group.reduce((sum, bank) => sum + bank.test.baselineMaeBp, 0) / group.length;
      const label = group.length === 1 ? group[0].name : groupLabels[key] + " (" + group.length + " banks)";
      scoreRows.push([esc(label), bp(modelMean), bp(priorMean)]);
      if (key === "baseline" && group.length > 1) {
        const sorted = [...group].sort((a, b) => a.test.maeBp - b.test.maeBp);
        const low = sorted[0], high = last(sorted);
        $("about-error-size").textContent = "Among these " + group.length + " banks, the no-change benchmark had a lower average error by " +
          bp(modelMean - priorMean) + ". The model’s error ranged from " + bp(low.test.maeBp) + " at " +
          low.name + " to " + bp(high.test.maeBp) + " at " + high.name + ".";
      }
    }
    let finding = "More overlapping bank and market observations are needed to score a quarter.";
    if (scored.length) {
      finding = "The no-change benchmark gave a closer estimate for " + baselineWins + " of " + scored.length + " banks. ";
      if (modelWins === 1) {
        const {name, test} = groups.model[0];
        finding += "The rate model was closer for " + name + " across " + test.sampleCount +
          (test.sampleCount === 1 ? " test quarter" : " test quarters") + " (" + testWindow(test) + ").";
      } else {
        finding += "The rate model was closer for " + modelWins + ".";
      }
      if (ties) finding += " The methods tied for " + ties + ".";
    }
    $("about-result").textContent = finding;
    $("about-error-detail").hidden = baselineWins < 2;
    $("about-scores").innerHTML = scoreRows.length ? '<p class="score-label">Mean absolute error · lower is better</p>' +
      table(["Bank or group", "Rate model", "No-change benchmark"], scoreRows, "One-quarter margin estimates using realized market rates") +
      '<p class="score-note">Each bank has equal weight. The test uses the market moves that actually occurred.</p>' : "";
    const totals = scored.length
      ? '<p>The rate model had lower average error for <b>' + modelWins + '</b> of ' + scored.length +
        ' banks. The no-change benchmark did better for <b>' + baselineWins + '</b>. ' +
        (ties ? 'The methods tied for ' + ties + '.' : '') + '</p>'
      : '<p>No bank has enough overlapping quarters to score yet.</p>';
    $("bank-tests").innerHTML = details("Compare accuracy across all " + rows.length + " banks",
      totals + table(["Bank", "Test period", "Quarters", "Model error", "Benchmark error", "Model − benchmark error", "Lower error"],
        rows, "One-quarter mean absolute error. A positive gap favors the no-change benchmark. Gaps use unrounded errors."));
  }

  function showBacktest() {
    const v = backtests.get(selected);
    const name = esc(bankName(getBank()));
    const example = $("benchmark-example");
    example.hidden = !v?.sampleCount;
    if (!v?.sampleCount) {
      $("accuracy-summary").innerHTML = '<p>' + name + ' needs three earlier quarter-to-quarter changes and a subsequent test with both market rates available.</p>';
      $("history-verdict").textContent = "More overlapping quarters are needed to score this bank.";
      $("backtest").replaceChildren();
      return;
    }
    const latest = last(v.rows);
    example.textContent = "For " + quarter(latest.period) + ", the benchmark reused " + bankName(getBank()) +
      "’s previous-quarter margin of " + pct(latest.baselineNim) + ". The actual margin was " + pct(latest.actualNim) +
      ", giving a benchmark error of " + bp(latest.baselineErrorBp) + " for that quarter.";
    const difference = Math.abs(v.maeBp - v.baselineMaeBp);
    const gap = difference < 0.05 ? "less than 0.1 bp" : bp(difference);
    const verdict = v.winner === "tie" ? "Both methods had equal average error."
      : (v.winner === "model" ? "The rate model" : "The no-change benchmark") +
        " had " + gap + " less error on average.";
    $("history-verdict").textContent = bankName(getBank()) + " averaged " + bp(v.maeBp) + " of error with the model and " + bp(v.baselineMaeBp) + " with the no-change benchmark (" + testWindow(v) + ").";
    $("accuracy-summary").innerHTML =
      '<p class="accuracy-period">' + name + ' · ' + v.sampleCount + ' test ' +
      (v.sampleCount === 1 ? 'quarter' : 'quarters') + '<br>' + esc(testWindow(v)) + '</p>' +
      '<dl><div><dt>Model average error</dt><dd>' + bp(v.maeBp) + '</dd></div>' +
      '<div><dt>No-change benchmark average error</dt><dd>' + bp(v.baselineMaeBp) + '</dd></div></dl>' +
      '<p>' + verdict + '</p>';
    $("backtest").innerHTML = details("See " + bankName(getBank()) + "’s quarterly errors",
      table(["Test quarter", "Actual margin", "Rate model estimate", "Prior quarter’s margin (benchmark)", "Model error", "Benchmark error"],
        v.rows.map(row => [esc(quarter(row.period)), pct(row.actualNim), pct(row.predictedNim),
          pct(row.baselineNim), bp(row.modelErrorBp), bp(row.baselineErrorBp)]),
        bankName(getBank()) + " one-quarter margin tests"));
  }

  function showManagementTest(bench) {
    let info = "";
    if (bench?.rows?.length) {
      info += details(
        "Compare with management’s rate-shock analysis",
        "<p>Both columns below measure the change in 12-month net interest income under an immediate, parallel rate move. Management uses its own business and balance-sheet assumptions. The main scenario above phases in the rate move over four quarters.</p>" +
          table(
            ["Immediate move", "Our model", "Management estimate"],
            bench.rows.map((x) => [
              signed(x.shockBp) + " bp",
              money(x.modelChange),
              money(x.reportedChange),
            ]),
            "Immediate management shock benchmark",
          ) +
          "<p>" +
          link(bench.source, "Company rate-risk filing") +
          "</p>",
      );
    }
    $("management-test").innerHTML = info;
  }
  function freshness() {
    const state = data.refresh;
    if (!state || dataMode === "Saved data")
      return "Saved data · Private review copy";
    if (state.offline) return "Offline local server · Showing saved data";
    const sources = Object.values(state.sources || {});
    const parts = [state.hosted ? "Scheduled daily updates" : "Private local server"];
    if (state.running) parts.push("Checking for new observations");
    if (state.lastAttempt) parts.push("Last checked " + new Date(state.lastAttempt).toLocaleString("en-US"));
    const failed = sources.filter(record => record.status === "error").length;
    if (failed) parts.push("Using saved observations for " + failed + (failed === 1 ? " source" : " sources"));
    if (sources.some(record => record.status === "contact-required")) parts.push("SEC contact needed for filing checks");
    return parts.join(" · ");
  }
  function showSourceStatus() {
    const records = data.refresh?.sources || {};
    const statuses = {ok: "Checked", error: "Using saved data", "contact-required": "SEC contact needed"};
    function row(id, name, observation) {
      const record = records[id];
      return [esc(name), esc(observation), esc(statuses[record?.status] || (dataMode === "Saved data" ? "Saved snapshot" : "Awaiting check")),
        esc(record?.lastSuccess ? new Date(record.lastSuccess).toLocaleString("en-US") : "—")];
    }
    const rows = data.banks.map(bank => row(bank.id, bankName(bank), quarter(last(ordered(bank.quarters))?.period)));
    for (const [key, name] of [["sofr", "SOFR"], ["twoYear", "Two-year Treasury"]]) {
      rows.push(row("markets", name, date(data.markets?.latest?.[key]?.date) || "—"));
    }
    $("source-status-table").innerHTML = table(["Source", "Latest observation", "Check status", "Last successful check"], rows, "Source update status");
    $("refresh-description").textContent = dataMode === "Saved data" ?
      "This copy contains the observations listed below. The private server checks for newer filings and market rates daily while it is running." :
      freshness();
  }
  function fieldnote() {
    if (!window.PricingFieldnote) return;
    const text = window.PricingFieldnote.render(data);
    $("fieldnote").innerHTML = text || "";
    const evidence = window.PricingFieldnote.quarterlyEvidence(data);
    $("quarterly-evidence").innerHTML = evidence;
    $("quarterly-findings").hidden = !evidence;
    $("case-example").hidden = !text;
    const sofi = data.banks.find(b => b.id === "sofi");
    const happen = data.banks.find(b => b.id === "happen");
    const peerRates = new Map((happen?.quarters || []).filter(q => Number.isFinite(q.depositRate) && q.depositRate >= 0)
      .map(q => [q.period, q]));
    const shared = last(ordered(sofi?.quarters).filter(q => peerRates.has(q.period)));
    $("home-pricing-case").hidden = !shared && !text;
    $("home-pricing-example").hidden = !shared;
    $("home-pricing-title").textContent = shared
      ? "Could SoFi match Happen and keep its margin?"
      : "How do consumer lenders fund their earning assets?";
    if (!shared) {
      $("home-break-even").textContent = "Start with the cost of matching a peer’s deposit rate, then test the asset yield needed to cover it.";
      return;
    }
    const peer = peerRates.get(shared.period);
    const history = sofi.quarters.filter(row => row.period <= shared.period);
    const outlook = window.PricingModel.analyze({...sofi, quarters: history}, data.markets, {shockBp: 0});
    const direct = window.PricingModel.peerSensitivity(shared, peer.depositRate, shared.nim);
    const threshold = direct.requiredYieldBp;
    const condition = Math.abs(threshold) < 1e-8 ? "could keep its asset yield unchanged" :
      threshold > 0 ? "would need to earn " + bp(threshold) + " more on its assets" :
      "could absorb a decline of " + bp(-threshold) + " in its asset yield";
    $("home-break-even").textContent = "Using " + quarter(shared.period) + " filings, SoFi " + condition +
      " to match Happen’s deposit rate and preserve its " + pct(shared.nim) +
      " net interest margin, holding balances and other funding rates fixed.";
    const expenseLabel = Math.abs(direct.annualExpenseChange) < 1e-8 ? "change in annual interest" :
      direct.annualExpenseChange > 0 ? "extra interest per year" : "interest saved per year";
    const paths = window.PricingModel.compareRatePaths(outlook, peer.depositRate);
    const quarters = outlook.quarters.length;
    const fullMatches = paths.filter(path => path.quartersMeetingTarget === quarters).length;
    const target = pct(shared.nim) + " margin target";
    let answer;
    if (fullMatches === paths.length) {
      answer = "<strong>Yes.</strong> SoFi meets its " + target + " every quarter in all three scenarios.";
    } else if (fullMatches > 0) {
      answer = "<strong>Only in some scenarios.</strong> SoFi meets its " + target + " every quarter in " +
        fullMatches + " of the three scenarios.";
    } else if (paths.some(path => path.quartersMeetingTarget > 0)) {
      answer = "<strong>No.</strong> SoFi meets its " + target + " in some quarters, but never for the full year.";
    } else {
      answer = "<strong>No.</strong> SoFi falls short of its " + target + " every quarter in all three scenarios.";
    }
    const horizon = quarter(outlook.quarters[0].period) + " through " + quarter(last(outlook.quarters).period);
    const rateMove = path => path.shockBp === 0 ? "Flat" : signed(path.shockBp) + " bp";
    $("home-pricing-result").innerHTML =
      '<p class="case-answer">' + answer + '</p>' +
      '<p class="case-cost"><strong>' + money(Math.abs(direct.annualExpenseChange)) + '</strong> ' + expenseLabel + '</p>' +
      '<figure class="case-paths"><figcaption>Four-quarter average margin after matching</figcaption><dl>' +
      paths.map(path => '<div><dt>Rates ' + rateMove(path).toLowerCase() + '</dt><dd>' + pct(path.matchedNim) + '</dd></div>').join("") +
      '</dl></figure>';
    $("home-pricing-detail").innerHTML =
      "<p>SoFi paid " + pct(shared.depositRate) + " and Happen paid " + pct(peer.depositRate) + " in " +
      esc(quarter(shared.period)) + ". Matching applies the " + bp(Math.abs(peer.depositRate - shared.depositRate) * 100) +
      " rate gap to SoFi’s " + money(shared.deposits) + " of interest-bearing deposits for a year.</p>" +
      "<p>From " + esc(horizon) + ", SOFR and the two-year Treasury yield follow the assumed rate path in four equal steps. " +
      "Balances and the matched deposit rate stay fixed. Asset yields and other funding rates respond using SoFi’s historical sensitivities.</p>" +
      table(["Assumed market move", "Average margin", "Quarters at target"], paths.map(path =>
        [rateMove(path), pct(path.matchedNim), path.quartersMeetingTarget + " of " + quarters]),
        "SoFi margin at Happen’s deposit rate under three hypothetical market paths") +
      '<p class="case-sources">' + link(shared.source, "SoFi filing") + ' · ' + link(peer.source, "Happen filing") + '</p>';
  }

  function modelNotes(r) {
    const f = r.fit,
      b = getBank(),
      m = data.markets || {},
      label = bankName(b),
      q = r.base;
    const directRates = [
      link(
        m.sources?.sofr ||
          "https://www.newyorkfed.org/markets/reference-rates/sofr",
        "Secured Overnight Financing Rate",
      ),
      link(
        m.sources?.twoYear ||
          "https://home.treasury.gov/resource-center/data-chart-center/interest-rates",
        "Two-year Treasury yield",
      ),
    ];
    const sources = ordered(b.quarters)
      .slice()
      .reverse()
      .filter(
        (v, i, arr) =>
          v.source && arr.findIndex((x) => x.source === v.source) === i,
      );
    $("method-content").innerHTML =
      '<div class="method-grid"><div class="method-block"><h3>What the ceiling measures</h3><p>The ceiling is the maximum average cost across the entire interest-bearing deposit portfolio consistent with the selected margin. A product’s advertised APY applies to that product’s eligible balances. Net interest margin reflects interest income less interest expense as a share of average earning assets. Operating costs, fees and credit losses enter profitability separately.</p></div>' +
      '<div class="method-block"><h3>How the rate shock works</h3><p>The starting point is ' +
      esc(quarter(q.period)) +
      " and its quarterly average benchmarks. Both SOFR and the two-year Treasury yield move in four equal steps. Balances and the funding mix stay fixed at the latest filing. Home shows the latest daily rates for comparison.</p></div>" +
      '<div class="method-block"><h3>How fast rates adjust</h3><p>For a one-percentage-point rise in its benchmark, ' +
      esc(label) + ' has the following modeled rate changes, in percentage points.</p>' +
      '<dl class="sensitivity-values"><div><dt>Asset yield</dt><dd>' + fmt(f.assetBeta) + '</dd></div>' +
      '<div><dt>Deposit cost</dt><dd>' + fmt(f.depositBeta) + '</dd></div>' +
      '<div><dt>Other funding cost</dt><dd>' + fmt(f.otherCostBeta) + '</dd></div></dl>' +
      '<p>Asset yield follows the two-year Treasury yield. Both funding costs follow SOFR. ' +
      (f.otherSampleCount < 3 ? "Too few quarters had material other borrowing to estimate a response, so other funding uses the model’s assumed sensitivity. " : "") +
      'Changing the margin target adjusts the ceiling.</p>' +
      details(
        "Model specification",
        "<p>" +
          esc(f.mode) +
          " across " +
          f.sampleCount +
          " matched quarterly changes. Each sensitivity is fit without an intercept, shrunk toward 0.25 for asset yields, 0.50 for deposits and 0.75 for other funding. The penalty is 0.25 squared percentage points and coefficients are bounded between 0 and 1.5. With fewer than three qualifying changes, the model uses those assumed sensitivities. Other funding needs at least 1% of earning assets in each quarter of a pair to estimate its sensitivity. The model starts from the latest filing-based net interest margin. For Goldman Sachs and Morgan Stanley, we calculate that margin from annualized net interest income and average earning assets. It weights average rates by quarter length and sums interest income net of funding costs across the year.</p>",
      ) +
      "</div>" +
      '<div class="method-block"><h3>Data you can verify</h3><ul class="source-list"><li>' +
      link(q.source, label + " · " + quarter(q.period) + " disclosure") +
      "</li>" +
      directRates.map((a) => "<li>" + a + "</li>").join("") +
      "</ul>" +
      (sources.length > 1
        ? details(
            "Historical company disclosures",
            '<ul class="source-list">' +
              sources
                .map(
                  (v) =>
                    "<li>" +
                    link(
                      v.source,
                      quarter(v.period) + " filing or earnings tables",
                    ) +
                    "</li>",
                )
                .join("") +
              "</ul>",
          )
        : "") +
      "</div></div>" +
      '<p class="source-notice">' +
      esc(freshness()) +
      " · Company observations through " +
      esc(quarter(q.period)) +
      ". Dates on market references are their observation dates. Scenarios reflect your selected assumptions.</p>";
  }
  function showMatchedPricing(r) {
    if (!peerQuote) {
      $("results").innerHTML = '<p class="callout">A peer average is needed to price this scenario. ' +
        '<a data-route="peers" href="' + window.PricingPages.href("peers") + '">Choose peers with a shared reporting quarter</a>, or select Modeled pricing.</p>';
      $("path-heading").hidden = true;
      $("path-figure").hidden = true;
      $("path-figure").replaceChildren();
      return;
    }
    const match = window.PricingModel.matchPeerRate(r, peerQuote.average);
    const bank = bankName(getBank());
    const base = r.base;
    const costLabel = Math.abs(match.annualExpenseChange) < 1e-8 ? "Annual expense change" :
      match.annualExpenseChange > 0 ? "Additional annual interest expense" : "Annual interest savings";
    const marginGap = match.targetGapBp;
    const relation = Math.abs(marginGap) < 1e-8 ? "at target" :
      (Math.abs(marginGap) < 0.05 ? "less than 0.1 bp" : bp(Math.abs(marginGap))) +
      (marginGap > 0 ? " above target" : " below target");
    const count = peerQuote.count;
    const decision = "The four-quarter margin is " + relation + ". " +
      match.quartersMeetingTarget + " of 4 quarters meet the " + pct(r.targetNim) + " target.";
    const threshold = match.everyQuarterCeiling < 0 ?
      'Even a 0% deposit rate would miss the target in ' + esc(quarter(match.bindingPeriod)) + '.' :
      'To meet the target in every quarter, the highest constant rate is ' + pct(match.everyQuarterCeiling) +
      '. The lowest ceiling occurs in ' + esc(quarter(match.bindingPeriod)) + '.';
    const calculation = '<p>Annual expense change = average interest-bearing deposits × ' +
      '(peer rate − current bank rate). Using USD millions, ' + fmt(base.deposits, 3) +
      ' × (' + fmt(match.peerRate, 6) + '% − ' + fmt(base.depositRate, 6) + '%) = ' +
      money(match.annualExpenseChange) + ' per year. Calculations use unrounded rates.</p>' +
      '<p>For each quarter, start with the scenario’s projected net interest income. Subtract the ' +
      'additional interest from replacing its modeled deposit rate with the peer rate, using the quarter’s ' +
      'share of a year. Divide the resulting income by average earning assets of ' + money(base.assets) +
      ' and annualize to obtain the margin. The four-quarter margin weights each quarter by its length.</p><p>' +
      link(base.source, bank + " · " + quarter(base.period) + " filing") + '</p>';
    $("results").innerHTML =
      '<div class="peer-panel match-rates"><dl class="peer-metrics">' +
      '<div><dt>' + esc(bank) + ' current rate</dt><dd id="match-current">' + pct(base.depositRate) + '</dd></div>' +
      '<div><dt>Ceiling for the four-quarter average margin</dt><dd id="match-ceiling">' + pct(r.summary.maxDepositRate) + '</dd></div>' +
      '<div><dt>Selected peer rate</dt><dd id="match-rate">' + pct(match.peerRate) + '</dd></div></dl></div>' +
      '<div class="result-card"><div class="result-main"><h3 id="match-expense-label">' + costLabel +
      '</h3><strong class="lead-value" id="match-expense">' + money(Math.abs(match.annualExpenseChange)) +
      '</strong><p>A ' + signed(match.rateChangeBp, 1) + ' bp change from ' + esc(bank) +
      '’s ' + esc(quarter(base.period)) + ' rate on ' + money(base.deposits) + ' of interest-bearing deposits.</p></div>' +
      '<div class="result-side"><div class="result-kpi"><span>Four-quarter margin after matching</span>' +
      '<strong id="match-margin">' + pct(match.nim) + '</strong></div>' +
      '<div class="result-kpi"><span>Margin minus target</span><strong id="match-gap">' +
      signed(marginGap, 1) + ' bp</strong></div><p class="interp" id="match-decision">' + esc(decision) + ' ' + threshold + '</p></div></div>' +
      '<div class="match-notes"><p>The ' + esc(quarter(peerQuote.period)) + ' rate for ' + count +
      (count === 1 ? ' peer' : ' peers') + ' applies' +
      ' immediately to the full deposit balance and stays fixed for four quarters. Balances stay fixed while asset yields and other funding costs follow the selected market scenario.</p>' +
      details("See the calculation and filing", calculation) + '</div>';
    $("path-description").textContent = "Compare the fixed peer rate with the maximum deposit rate that preserves the margin target in each quarter.";
    chart($("path-figure"), match.quarters,
      [series.max, { ...series.dep, key: "peerRate", label: "Matched peer rate" }],
      "Quarterly deposit-rate ceiling and matched peer rate", [
        { key: "nim", label: "Margin after matching", format: pct },
        { key: "targetGapBp", label: "Margin minus target", format: value => signed(value, 1) + " bp" },
        { key: "nii", label: "Net interest income", format: money },
      ]);
  }

  function showDirectSensitivity() {
    const section = $("direct-sensitivity");
    section.hidden = !result || !peerQuote;
    if (section.hidden) return;
    const {base, targetNim} = result;
    $("sensitivity-context").textContent = "Match the " + pct(peerQuote.average) + " peer rate (" + quarter(peerQuote.period) +
      ") on " + bankName(getBank()) + "’s " + money(base.deposits) + " of interest-bearing deposits (" + quarter(base.period) +
      "). Both changes below apply immediately for one year, with balances fixed. Other funding means borrowing outside deposits.";
    const assetMove = $("asset-move").valueAsNumber;
    const fundingMove = $("funding-move").valueAsNumber;
    const output = $("direct-result");
    if (![assetMove, fundingMove].every(Number.isFinite)) {
      output.textContent = "Enter both changes in basis points to calculate the margin.";
      return;
    }
    const direct = window.PricingModel.peerSensitivity(base, peerQuote.average, targetNim, assetMove, fundingMove);
    const outcome = Math.abs(direct.gapBp) < 1e-8 ? "The bank exactly meets the target." :
      "The margin is " + (Math.abs(direct.gapBp) < 0.05 ? "less than 0.1 bp" : bp(Math.abs(direct.gapBp))) +
      (direct.gapBp > 0 ? " above" : " below") + " the " + pct(targetNim) + " target.";
    output.innerHTML = '<dl class="case-numbers"><div><dt>minimum asset-yield change to reach target</dt><dd>' +
      signed(direct.requiredYieldBp, 1) + ' bp</dd></div><div><dt>margin with your changes</dt><dd>' +
      pct(direct.nim) + '</dd></div></dl><p>' + outcome +
      (direct.requiredYieldBp < 0 ? " A negative minimum means asset yield can fall by that amount." : "") + '</p>';
  }

  function showRatePaths(r) {
    const paths = window.PricingModel.compareRatePaths(r, peerQuote?.average);
    const selectedPath = paths.find(path => path.shockBp === r.shockBp);
    const move = r.shockBp === 0 ? "stay flat" :
      (r.shockBp > 0 ? "rise" : "fall") + " by " + Math.abs(r.shockBp) + " bp";
    const bank = bankName(getBank());
    const horizon = quarter(r.quarters[0].period) + " through " + quarter(last(r.quarters).period);
    const ceiling = selectedPath.everyQuarterCeiling;
    let verdict = "If market rates " + move + ", " + bank;
    if (ceiling < 0) {
      verdict += " would miss its " + pct(r.targetNim) + " margin target in " +
        quarter(selectedPath.bindingPeriod) + " even if it paid 0% on deposits.";
    } else {
      verdict += " could pay up to " + pct(ceiling) + " on deposits and meet its " +
        pct(r.targetNim) + " margin target every quarter from " + horizon + ".";
      if (r.quarters.filter(q => Math.abs(q.maxDepositRate - ceiling) < 1e-8).length === 1) {
        verdict += " " + quarter(selectedPath.bindingPeriod) + " sets that limit.";
      }
    }
    if (peerQuote) {
      const gap = selectedPath.roomVsPeerBp;
      const distance = Math.abs(gap) < 0.05 ? "less than 0.1 bp" : bp(Math.abs(gap));
      const peerVerb = peerQuote.count === 1 ? " paid " : " averaged ";
      verdict += " " + peerQuote.label + peerVerb + pct(peerQuote.average) + " in " + quarter(peerQuote.period) + ". ";
      verdict += Math.abs(gap) <= 1e-8 ? "Matching that rate puts the bank at its ceiling." :
        gap > 0 ? "The bank could match that rate with " + distance + " to spare." :
        "Matching that rate would put the bank " + distance + " over its ceiling.";
    } else {
      verdict += " " + $("peer-context").textContent;
    }
    $("path-verdict").textContent = verdict;
    const rows = paths.map(path => {
      const label = path.shockBp === 0 ? "Flat" :
        (path.shockBp > 0 ? "Rising" : "Falling") + " (" + signed(path.shockBp) + " bp)";
      const active = path.shockBp === r.shockBp;
      const gap = path.roomVsPeerBp;
      return [
        active ? '<strong class="selected-path">' + label + ' · selected</strong>' : label,
        pct(path.matchedNim),
        path.everyQuarterCeiling < 0 ? "No feasible rate" : pct(path.everyQuarterCeiling),
        gap === null ? "—" : Math.abs(gap) <= 1e-8 ? "At ceiling" :
          (Math.abs(gap) < 0.05 ? "&lt;0.1 bp" : bp(Math.abs(gap))) + (gap > 0 ? " to spare" : " over ceiling"),
        path.quartersMeetingTarget === null ? "—" : path.quartersMeetingTarget + " of 4",
      ];
    });
    $("path-comparison").innerHTML = table(
      ["Market rate path", "Average margin if matched", "Ceiling to meet target every quarter", "Room to match peers", "Quarters meeting target if matched"],
      rows, bank + " deposit pricing from " + horizon);
    $("rate-paths").hidden = false;
  }

  function renderScenario() {
    const bank = pricingBank(),
      input = $("target");
    const targetVal = input.valueAsNumber;
    $("modeled-pricing").setAttribute("aria-pressed", String(!matchingPeers));
    $("match-peers").setAttribute("aria-pressed", String(matchingPeers));
    $("path-heading").hidden = false;
    $("path-figure").hidden = false;
    $("rate-paths").hidden = true;
    $("direct-sensitivity").hidden = true;
    if (!bank || !Number.isFinite(targetVal) || !input.validity.valid) {
      $("results").innerHTML =
        '<div class="callout bad-input">Enter a target margin from 0% to 25% in increments of 0.01% to calculate a scenario.</div>';
      $("path-figure").innerHTML = "";
      $("path-heading").hidden = true;
      $("path-figure").hidden = true;
      result = null;
      return;
    }
    const shock = Number($("shock").value);
    $("shock-label").textContent = signed(shock) + " bp";
    $("shock").setAttribute(
      "aria-valuetext",
      signed(shock) + " basis points after four quarters",
    );
    let r;
    try {
      r = window.PricingModel.analyze(bank, data.markets || {}, {
        shockBp: shock,
        targetNim: targetVal,
      });
    } catch {
      $("results").innerHTML =
        '<div class="callout">A complete quarter of disclosures is needed to calculate this company’s scenario.</div>';
      $("path-figure").innerHTML = "";
      $("path-heading").hidden = true;
      $("path-figure").hidden = true;
      $("management-test").replaceChildren();
      $("method-content").innerHTML = "";
      result = null;
      return;
    }
    result = r;
    showDirectSensitivity();
    showRatePaths(r);
    showManagementTest(r.benchmark);
    modelNotes(r);
    if (matchingPeers) {
      showMatchedPricing(r);
      return;
    }
    $("path-description").textContent = "How the modeled deposit cost compares with the maximum rate at your target margin.";
    const s = r.summary;
    const headroom = s.headroomBp,
      dist = Math.abs(headroom);
    const interpretation =
      s.maxDepositRate < 0
        ? "This margin target would require a negative average deposit cost under these assumptions."
        : dist < 0.05
          ? "The modeled deposit cost matches the ceiling for your target."
          : headroom > 0
            ? "The bank could pay about " +
              bp(dist) +
              " more on average and still reach your target margin."
            : "The modeled deposit cost is " +
              bp(dist) +
              " above the ceiling for your target margin.";
    $("results").innerHTML =
      '<div class="result-card"><div class="result-main"><h3>Deposit-rate ceiling for the four-quarter average margin</h3><strong class="lead-value">' +
      pct(s.maxDepositRate) +
      "</strong><p>" + (s.maxDepositRate < 0
        ? "Even at zero deposit interest, the average margin would fall below the " + pct(r.targetNim) + " target."
        : "At this rate, " + esc(bankName(bank)) + " would average a " + pct(r.targetNim) +
          " margin over the full period. Individual quarters can fall below target.") + "</p>" +
      '</div><div class="result-side"><div class="result-kpi"><span>Modeled deposit cost</span><strong>' +
      pct(s.depositRate) +
      '</strong></div><div class="result-kpi"><span>Modeled net interest margin</span><strong>' +
      pct(s.nim) +
      '</strong></div><p class="interp">' +
      esc(interpretation) +
      '</p></div></div><p class="income-line"><span>Four-quarter net interest income</span><strong>' +
      money(s.nii) +
      '</strong><span class="vs-flat">' +
      (Math.abs(s.niiChange) < 0.05
        ? "Unchanged from a flat-rate scenario"
        : money(Math.abs(s.niiChange)) +
          (s.niiChange >= 0 ? " above" : " below") +
          " a flat-rate scenario") +
      "</span></p>";
    chart(
      $("path-figure"),
      r.quarters,
      [series.max, { ...series.dep, label: "Modeled deposit cost" }],
      "Projected deposit costs and maximum deposit rate",
      [
        { key: "nim", label: "Net interest margin", format: pct },
        { key: "nii", label: "Net interest income", format: money },
        { key: "niiChange", label: "NII change vs. flat", format: money },
      ],
    );
  }
  function changeBank() {
    selected = $("bank").value;
    showBacktest();
    $("management-test").replaceChildren();
    updatePeerChoices();
    showPeers();
    const b = pricingBank(),
      hist = ordered(b.quarters),
      latest = last(hist);
    if (!latest) {
      $("bank-quarter").textContent = "No filings available";
      $("target").value = "";
      renderScenario();
      history();
      return;
    }
    $("target").value = (targets.get(selected) ?? latest.nim).toFixed(2);
    $("bank-quarter").textContent =
      "Starting quarter · " + quarter(latest.period);
    showMarketReference();
    renderScenario();
    history();
  }
  function init() {
    const banks = (data?.banks || []).filter(
      (b) => b && b.id && Array.isArray(b.quarters) && b.quarters.length,
    );
    if (!banks.length || !window.PricingModel) {
      $("load-message").textContent =
        "The saved company data or model could not be loaded. Open the complete project preview to explore the scenarios.";
      return;
    }
    data = { ...data, banks };
    updateBacktests();
    showSourceStatus();
    $("bank").innerHTML = Object.entries(groupNames).map(([group, name]) =>
      '<optgroup label="' + esc(name) + '">' +
      banks.filter((bank) => bank.peerGroup === group).map((bank) =>
        '<option value="' + esc(bank.id) + '">' + esc(bank.name) +
        (bank.id === "happen" ? " (formerly LendingClub)" : "") + "</option>"
      ).join("") + "</optgroup>"
    ).join("");
    $("bank").value = banks.some((bank) => bank.id === "sofi") ? "sofi" : banks[0].id;
    function updatePeerSelection() {
      const previousPeriod = result?.base.period;
      useCaseQuarter = false;
      showPeers();
      if (previousPeriod && previousPeriod !== last(ordered(getBank().quarters))?.period) {
        changeBank();
      } else {
        renderScenario();
      }
    }
    $("peer-group").addEventListener("change", () => {
      updatePeerChoices();
      updatePeerSelection();
    });
    $("peer-options").addEventListener("change", (event) => {
      const input = event.target;
      if (!input.matches('input[type="checkbox"]')) return;
      if (input.checked) customPeers.add(input.value);
      else customPeers.delete(input.value);
      updatePeerSelection();
    });
    $("workspace").hidden = false;
    $("load-message").hidden = true;
    $("bank").addEventListener("change", () => {
      useCaseQuarter = false;
      changeBank();
    });
    for (const button of [$("modeled-pricing"), $("match-peers")]) {
      button.addEventListener("click", () => {
        matchingPeers = button.id === "match-peers";
        renderScenario();
      });
    }
    for (const id of ["asset-move", "funding-move"]) $(id).addEventListener("input", showDirectSensitivity);
    window.addEventListener("sofi-happen-case", () => {
      if (!banks.some(b => b.id === "sofi") || !banks.some(b => b.id === "happen")) return;
      $("bank").value = "sofi";
      $("peer-group").value = "custom";
      customPeers.clear();
      customPeers.add("happen");
      useCaseQuarter = true;
      matchingPeers = true;
      targets.delete("sofi");
      $("shock").value = "0";
      $("asset-move").value = "0";
      $("funding-move").value = "0";
      changeBank();
    });
    $("shock").addEventListener("input", renderScenario);
    $("target").addEventListener("input", () => {
      if (
        Number.isFinite($("target").valueAsNumber) &&
        $("target").validity.valid
      )
        targets.set(selected, $("target").valueAsNumber);
      renderScenario();
    });
    $("reset").addEventListener("click", () => {
      const q = last(ordered(pricingBank().quarters));
      if (q) {
        targets.delete(selected);
        $("target").value = q.nim.toFixed(2);
        renderScenario();
      }
    });
    $("show-bank").addEventListener("click", () => {
      marketHistory = false;
      history();
    });
    $("show-market").addEventListener("click", () => {
      marketHistory = true;
      history();
    });
    changeBank();
    fieldnote();
    window.addEventListener("pricing-page", event => {
      if (event.detail === "home") showMarketReference();
      if (event.detail === "history") history();
      if (event.detail === "scenario") renderScenario();
    });
    window.PricingPages.ready();
    let resizeTimer,
      prevWidth = window.innerWidth;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (Math.abs(window.innerWidth - prevWidth) < 3) return;
        prevWidth = window.innerWidth;
        showMarketReference();
        history();
        if (result) renderScenario();
      }, 140);
    });
  }
  async function localData() {
    const res = await fetch("/api/data", {
      cache: "no-store",
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return null;
    const body = await res.json();
    return body?.banks?.length && body.banks.every((bank) => bank.peerGroup in groupNames) ? body : null;
  }
  async function followRefresh() {
    try {
      const next = await localData();
      if (!next) throw new Error("Local service unavailable");
      const changed = dataMode !== "Local server data" || JSON.stringify(next.refresh) !== JSON.stringify(data.refresh)
        || next.banks.some((bank, i) => last(bank.quarters)?.period !== last(data.banks[i]?.quarters || [])?.period);
      if (changed) {
        data = next;
        dataMode = "Local server data";
        updateBacktests();
        showSourceStatus();
        if (document.activeElement === $("target")) {
          showPeers();
          const latest = last(ordered(pricingBank().quarters));
          $("bank-quarter").textContent = "Starting quarter · " + quarter(latest?.period);
          updatePeerChoices();
          showBacktest();
          showMarketReference();
          renderScenario();
          history();
        } else {
          changeBank();
        }
        fieldnote();
      }
      if (!changed) $("refresh-description").textContent = freshness();
    } catch {
      $("refresh-description").textContent = "The private server is unavailable. Showing the last observations loaded.";
    } finally {
      if (!data.refresh?.offline) setTimeout(followRefresh, data.refresh?.running ? 5000 : 60000);
    }
  }
  async function load() {
    data = window.PROJECT_DATA;
    if (data.refresh?.hosted) dataMode = "GitHub Pages";
    const local =
      ["localhost", "127.0.0.1"].includes(location.hostname) &&
      ["http:", "https:"].includes(location.protocol);
    if (local) {
      try {
        const body = await localData();
        if (body) {
          data = body;
          dataMode = "Local server data";
        }
      } catch {
        dataMode = "Saved data";
      }
    }
    init();
    if (local && !data?.refresh?.offline && !$("workspace").hidden)
      setTimeout(followRefresh, data?.refresh?.running ? 5000 : 60000);
  }
  load().catch(() => {
    $("load-message").hidden = false;
    $("load-message").textContent =
      "The research view could not load completely. Reload the page or reopen the downloaded preview.";
  });
})();
