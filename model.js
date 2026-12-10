(function (global) {
  "use strict";

  // Rates in percentage points, balances and quarterly cash flows in USD millions.
  const prior = { assetBeta: 0.25, depositBeta: 0.50, otherCostBeta: 0.75 };
  const ridgeWeight = 0.25; // one 0.50 percentage point change squared
  const minHistory = 3;
  const finite = Number.isFinite;

  function quarterIndex(period) {
    const match = /^(\d{4})Q([1-4])$/.exec(period);
    if (!match) throw new Error("Invalid quarter label: " + period);
    return Number(match[1]) * 4 + Number(match[2]) - 1;
  }

  function periodFromIndex(index) {
    return Math.floor(index / 4) + "Q" + (index % 4 + 1);
  }

  function yearFraction(period) {
    const index = quarterIndex(period);
    const year = Math.floor(index / 4);
    const month = (index % 4) * 3;
    const start = Date.UTC(year, month, 1);
    const end = Date.UTC(year, month + 3, 1);
    return (end - start) / (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1));
  }

  function otherFundingRate(row) {
    if (!row.otherFunding) return 0;
    // Recover the filing's own annualization factor using the more precise cash-flow values.
    const annualizer = row.nii > 0 && row.nim > 0
      ? (row.assets * row.nim / 100) / row.nii
      : 1 / yearFraction(row.period);
    return (row.interestExpense - row.depositExpense) / row.otherFunding * annualizer * 100;
  }

  function transitions(history, markets) {
    const ratesByQuarter = new Map((markets?.quarters || []).map(m => [m.period, m]));
    const result = [];
    for (let i = 1; i < history.length; i++) {
      const previous = history[i - 1];
      const current = history[i];
      const m0 = ratesByQuarter.get(previous.period);
      const m1 = ratesByQuarter.get(current.period);
      if (!m0 || !m1 || quarterIndex(current.period) !== quarterIndex(previous.period) + 1) continue;
      if (![m0.sofr, m0.twoYear, m1.sofr, m1.twoYear].every(finite)) continue;
      // If non-deposit borrowings are tiny, a rounded quarterly expense can move
      // their implied rate dramatically. Exclude such pairs from this fit only.
      const meaningfulOther = [previous, current].every(r => r.otherFunding >= r.assets * 0.01);
      result.push({
        previous, current,
        shortMove: m1.sofr - m0.sofr,
        twoYearMove: m1.twoYear - m0.twoYear,
        depMove: current.depositRate - previous.depositRate,
        assetMove: current.assetYield - previous.assetYield,
        otherMove: meaningfulOther ? otherFundingRate(current) - otherFundingRate(previous) : null
      });
    }
    return result;
  }

  function passThrough(pairs, marketField, bankField, anchor) {
    const observed = pairs.filter(p => finite(p[bankField]));
    if (observed.length < minHistory) return anchor;
    let numerator = ridgeWeight * anchor;
    let denominator = ridgeWeight;
    for (const p of observed) {
      numerator += p[marketField] * p[bankField];
      denominator += p[marketField] ** 2;
    }
    return Math.max(0, Math.min(1.5, numerator / denominator));
  }

  function calibrate(pairs) {
    const otherSampleCount = pairs.filter(p => finite(p.otherMove)).length;
    return {
      sampleCount: pairs.length, otherSampleCount,
      mode: pairs.length >= minHistory ? "Historical fit" : "Assumed pass-through",
      assetBeta: passThrough(pairs, "twoYearMove", "assetMove", prior.assetBeta),
      depositBeta: passThrough(pairs, "shortMove", "depMove", prior.depositBeta),
      otherCostBeta: passThrough(pairs, "shortMove", "otherMove", prior.otherCostBeta)
    };
  }

  function project(base, fit, period, shortMove, twoYearMove, targetNim) {
    const assetYield = Math.max(0, base.assetYield + fit.assetBeta * twoYearMove);
    const depositRate = Math.max(0, base.depositRate + fit.depositBeta * shortMove);
    const startOtherRate = otherFundingRate(base);
    const otherMove = Math.max(-Math.max(startOtherRate, 0), fit.otherCostBeta * shortMove);
    const nonDepositWeight = base.otherFunding / base.assets;
    const depositWeight = base.deposits / base.assets;
    // Anchoring on reported NIM reconciles source rounding and day-count differences.
    const nimBeforeDepositChange = base.nim + (assetYield - base.assetYield) - nonDepositWeight * otherMove;
    const nim = nimBeforeDepositChange - depositWeight * (depositRate - base.depositRate);
    const maxDepositRate = base.depositRate + (nimBeforeDepositChange - targetNim) / depositWeight;
    const time = yearFraction(period);
    const nii = base.assets * (nim / 100) * time;
    return {
      period, assetYield, depositRate, maxDepositRate, headroomBp: (maxDepositRate - depositRate) * 100,
      nim, nii, niiChange: base.assets * ((nim - base.nim) / 100) * time,
      shockBp: shortMove * 100, yearFraction: time
    };
  }

  function forecast(base, fit, shockBp, targetNim, immediate = false) {
    const baseIndex = quarterIndex(base.period);
    const quarters = [1, 2, 3, 4].map(q => {
      const move = shockBp / 100 * (immediate ? 1 : q / 4);
      return project(base, fit, periodFromIndex(baseIndex + q), move, move, targetNim);
    });
    const sum = key => quarters.reduce((sum, q) => sum + q[key], 0);
    const duration = sum("yearFraction");
    const weightedAverage = key => quarters.reduce((sum, q) => sum + q[key] * q.yearFraction, 0) / duration;
    const summary = {
      nii: sum("nii"), niiChange: sum("niiChange"), nim: weightedAverage("nim"),
      assetYield: weightedAverage("assetYield"), depositRate: weightedAverage("depositRate"),
      maxDepositRate: weightedAverage("maxDepositRate"), headroomBp: weightedAverage("headroomBp")
    };
    return { quarters, summary };
  }

  function validate(pairs) {
    const rows = [];
    for (let i = minHistory; i < pairs.length; i++) {
      const p = pairs[i];
      const fit = calibrate(pairs.slice(0, i));
      // Condition on the observed market move in the test quarter; its bank outcomes
      // and balance changes are not available to this one-step model.
      const next = project(p.previous, fit, p.current.period, p.shortMove, p.twoYearMove, p.previous.nim);
      rows.push({
        period: p.current.period, actualNim: p.current.nim,
        predictedNim: next.nim, baselineNim: p.previous.nim,
        modelErrorBp: Math.abs(next.nim - p.current.nim) * 100,
        baselineErrorBp: Math.abs(p.previous.nim - p.current.nim) * 100
      });
    }
    const mean = key => rows.reduce((sum, row) => sum + row[key], 0) / rows.length;
    const maeBp = rows.length ? mean("modelErrorBp") : null;
    const baselineMaeBp = rows.length ? mean("baselineErrorBp") : null;
    let winner = null;
    if (rows.length) {
      const difference = baselineMaeBp - maeBp;
      winner = Math.abs(difference) < 1e-8 ? "tie" : difference > 0 ? "model" : "baseline";
    }
    return { sampleCount: rows.length, maeBp, baselineMaeBp, winner, rows };
  }

  function eligible(row) {
    return /^\d{4}Q[1-4]$/.test(row.period) && row.assets > 0 && row.deposits > 0 &&
      row.otherFunding >= 0 && [row.assets, row.deposits, row.otherFunding, row.assetYield,
        row.depositRate, row.nim, row.interestExpense, row.depositExpense, row.nii].every(finite);
  }

  function bankHistory(bank) {
    const sorted = (bank.quarters || []).filter(eligible).sort((a, b) => a.period.localeCompare(b.period));
    return [...new Map(sorted.map(q => [q.period, q])).values()];
  }

  function backtest(bank, markets) {
    return validate(transitions(bankHistory(bank), markets));
  }

  function analyze(bank, markets, options = {}) {
    const history = bankHistory(bank);
    const base = history[history.length - 1];
    if (!base) throw new Error("No usable quarterly disclosures for this company.");
    const shockBp = options.shockBp ?? 0;
    const targetNim = options.targetNim ?? base.nim;
    if (![shockBp, targetNim].every(finite)) throw new Error("Use numeric values for the rate shock and target margin.");

    const pairs = transitions(history, markets);
    const fit = calibrate(pairs);
    const output = forecast(base, fit, shockBp, targetNim);
    const warnings = [];
    if (fit.sampleCount < minHistory) warnings.push("Historical overlap is limited. The model uses assumed repricing rates.");
    if (output.quarters.some(q => q.maxDepositRate < 0)) warnings.push("A negative ceiling means the target margin cannot be met with a nonnegative deposit rate in that quarter.");
    const published = bank.shockBenchmark;
    let benchmark = null;
    if (published?.period === base.period && Array.isArray(published.scenarios)) {
      const rows = published.scenarios.filter(s => finite(s.shockBps) && finite(s.deltaNii)).map(s => ({
        shockBp: s.shockBps, reportedChange: s.deltaNii,
        modelChange: forecast(base, fit, s.shockBps, base.nim, true).summary.niiChange
      }));
      if (rows.length) benchmark = { period: base.period, source: published.source, rows };
    }
    return { base, shockBp, targetNim, ...output, fit, validation: validate(pairs), benchmark, warnings };
  }

  function assessConstantRate(quarters, peerRate) {
    const binding = quarters.reduce((lowest, q) => q.maxDepositRate < lowest.maxDepositRate ? q : lowest);
    const roomBp = q => (q.maxDepositRate - peerRate) * 100;
    return {
      everyQuarterCeiling: binding.maxDepositRate,
      bindingPeriod: binding.period,
      roomVsPeerBp: peerRate === null ? null : roomBp(binding),
      quartersMeetingTarget: peerRate === null ? null : quarters.filter(q => roomBp(q) >= -1e-8).length
    };
  }

  function compareRatePaths(scenario, peerRate = null) {
    const {base, fit, targetNim, shockBp} = scenario;
    const moves = [...new Set([-100, 0, 100, shockBp])].sort((a, b) => a - b);
    return moves.map(move => {
      const path = move === shockBp ? scenario : forecast(base, fit, move, targetNim);
      const matchedNim = peerRate === null ? null : matchPeerRate({...path, base, targetNim}, peerRate).nim;
      return {shockBp: move, matchedNim, ...assessConstantRate(path.quarters, peerRate)};
    });
  }

  // Both direct shocks apply immediately to the balances in the starting filing.
  function peerSensitivity(base, peerRate, targetNim, assetMoveBp = 0, otherMoveBp = 0) {
    if (![peerRate, targetNim, assetMoveBp, otherMoveBp].every(finite) || peerRate < 0)
      throw new Error("Use finite rates and a nonnegative peer deposit rate.");
    const annualExpenseChange = base.deposits * (peerRate - base.depositRate) / 100;
    const depositDragBp = annualExpenseChange / base.assets * 10000;
    const otherDragBp = otherMoveBp * base.otherFunding / base.assets;
    const requiredYieldBp = (targetNim - base.nim) * 100 + depositDragBp + otherDragBp;
    const gapBp = assetMoveBp - requiredYieldBp;
    return {annualExpenseChange, requiredYieldBp, gapBp, nim: targetNim + gapBp / 100};
  }

  // Apply the same observed peer rate throughout the forecast. Asset yields
  // and nondeposit funding follow the original market scenario in both cases.
  function matchPeerRate(scenario, peerRate) {
    if (!finite(peerRate) || peerRate < 0) throw new Error("Select a valid peer deposit rate.");
    const { base, targetNim } = scenario;
    const rateChange = peerRate - base.depositRate;
    const {annualExpenseChange} = peerSensitivity(base, peerRate, targetNim);
    const quarters = scenario.quarters.map(q => {
      const expenseVsModeled = base.deposits * (peerRate - q.depositRate) / 100 * q.yearFraction;
      const nii = q.nii - expenseVsModeled;
      const nim = 100 * nii / (base.assets * q.yearFraction);
      return { period: q.period, peerRate, maxDepositRate: q.maxDepositRate, nii, nim,
        targetGapBp: (nim - targetNim) * 100, yearFraction: q.yearFraction };
    });
    const duration = quarters.reduce((sum, q) => sum + q.yearFraction, 0);
    const nii = quarters.reduce((sum, q) => sum + q.nii, 0);
    const nim = 100 * nii / (base.assets * duration);
    return {
      peerRate, rateChangeBp: rateChange * 100, annualExpenseChange, quarters,
      nim, targetGapBp: (nim - targetNim) * 100,
      ...assessConstantRate(quarters, peerRate)
    };
  }

  const api = { analyze, backtest, matchPeerRate, compareRatePaths, peerSensitivity };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.PricingModel = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
