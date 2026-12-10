"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {analyze, backtest, compareRatePaths} = require("../model.js");
const dataDirectory = path.join(__dirname, "../data");
const read = file => JSON.parse(fs.readFileSync(path.join(dataDirectory, file), "utf8"));
const near = (actual, expected, tolerance = 1e-8) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `Expected ${actual} to approximate ${expected}`);

const markets = read("markets.json");
for (const name of ["sofi", "happen"]) {
  const bank = read(name + ".json");
  const flat = analyze(bank, markets, {shockBp: 0});
  near(flat.summary.nim, flat.base.nim);
  near(flat.summary.maxDepositRate, flat.base.depositRate);
  near(flat.summary.niiChange, 0);
  assert.equal(flat.quarters.length, 4);
  const elevated = analyze(bank, markets, {shockBp: 100, targetNim: flat.base.nim});
  const stricter = analyze(bank, markets, {shockBp: 100, targetNim: flat.base.nim + 1});
  near(elevated.summary.nii, stricter.summary.nii);
  near(elevated.summary.maxDepositRate - stricter.summary.maxDepositRate, flat.base.assets / flat.base.deposits);

  // Calculate the post-repricing net interest income directly in dollars.
  for (const quarter of elevated.quarters) {
    const netWithCeiling = quarter.nii - (quarter.maxDepositRate - quarter.depositRate) / 100 * flat.base.deposits * quarter.yearFraction;
    near(netWithCeiling, flat.base.assets * elevated.targetNim / 100 * quarter.yearFraction);
  }
  assert.ok(elevated.fit.sampleCount >= 3, "Need enough overlapping quarterly changes to estimate pass-through.");
  assert.ok(elevated.validation.sampleCount >= 1, "No walk-forward observations for " + name);
  const revised = structuredClone(bank);
  const lastActual = revised.quarters.find(q => q.period === flat.base.period);
  lastActual.nim += 5;
  lastActual.depositRate += 1;
  const alternate = analyze(revised, markets);
  near(alternate.validation.rows.at(-1).predictedNim, flat.validation.rows.at(-1).predictedNim);
  const noHistory = analyze({quarters: [flat.base]}, {quarters: []});
  assert.equal(noHistory.validation.maeBp, null);
  assert.equal(noHistory.fit.mode, "Assumed pass-through");

  console.log(JSON.stringify({
    bank: name, basePeriod: flat.base.period, fit: flat.fit,
    validation: {count: flat.validation.sampleCount, maeBp: flat.validation.maeBp, flatMaeBp: flat.validation.baselineMaeBp},
    rise100: elevated.summary, benchmark: flat.benchmark
  }));
}

// Reproduce the single-peer check from the Q3 2026 earnings exhibits in README.
const { matchPeerRate, peerSensitivity } = require("../model.js");
const sofi = read("sofi.json");
const flat = analyze(sofi, markets, { shockBp: 0, targetNim: 6.14 });
const matched = matchPeerRate(flat, 3.62);
const required = peerSensitivity(flat.base, 3.62, 6.14);
near(required.requiredYieldBp, 44.498053728536476);
near(required.annualExpenseChange, 267.360335);
near(required.nim, matched.nim);
const withFunding = peerSensitivity(flat.base, 3.62, 6.14, 50, 100);
near(withFunding.requiredYieldBp, required.requiredYieldBp + 100 * flat.base.otherFunding / flat.base.assets);
near(peerSensitivity(flat.base, 3.62, 6.14, withFunding.requiredYieldBp, 100).nim, 6.14);
near(peerSensitivity(flat.base, 3.62, 6.24).requiredYieldBp, required.requiredYieldBp + 10);
near(peerSensitivity(flat.base, flat.base.depositRate, flat.base.nim).gapBp, 0);
near(matched.annualExpenseChange, 267.360335);
near(matched.nim, 6.14 - 100 * 267.360335 / 60083.602);
near(matched.targetGapBp, (matched.nim - 6.14) * 100);
assert.equal(matched.quartersMeetingTarget, 0);
const unchanged = matchPeerRate(flat, flat.base.depositRate);
near(unchanged.annualExpenseChange, 0);
near(unchanged.targetGapBp, 0);
assert.equal(unchanged.quartersMeetingTarget, 4);

for (const filename of fs.readdirSync(dataDirectory).filter(f => /^[a-z]+\.json$/.test(f) && f !== "markets.json")) {
  const bank = read(filename);
  const score = backtest(bank, markets);
  const quarters = [...bank.quarters].sort((a, b) => a.period.localeCompare(b.period));
  let sumModel = 0;
  let sumBaseline = 0;
  for (const row of score.rows) {
    const index = quarters.findIndex(q => q.period === row.period);
    const prior = quarters[index - 1];
    const actual = quarters[index];
    near(row.baselineNim, prior.nim);
    near(row.actualNim, actual.nim);
    // Remove future quarters and alter the held-out bank outcomes. Neither can
    // affect the model prediction for this quarter, but the scored error must change.
    const history = quarters.slice(0, index);
    const revised = {...actual, nim: row.predictedNim + 2, assetYield: 8, depositRate: 3};
    const asOf = {quarters: markets.quarters.filter(q => q.period <= row.period)};
    const heldOut = backtest({quarters: [...history, revised]}, asOf).rows.at(-1);
    near(heldOut.predictedNim, row.predictedNim);
    near(heldOut.modelErrorBp, 200);
    near(row.modelErrorBp, 100 * Math.abs(row.predictedNim - actual.nim));
    near(row.baselineErrorBp, 100 * Math.abs(prior.nim - actual.nim));
    sumModel += row.modelErrorBp;
    sumBaseline += row.baselineErrorBp;
  }
  assert.equal(score.sampleCount, score.rows.length);
  assert.ok(score.sampleCount > 0);
  near(score.maeBp, sumModel / score.sampleCount);
  near(score.baselineMaeBp, sumBaseline / score.sampleCount);
  const custom = analyze(bank, markets, {shockBp: 75});
  const comparisons = compareRatePaths(custom, custom.base.depositRate);
  assert.deepEqual(comparisons.map(path => path.shockBp), [-100, 0, 75, 100]);
  for (const row of comparisons) {
    const path = analyze(bank, markets, {shockBp: row.shockBp});
    const limit = Math.min(...path.quarters.map(q => q.maxDepositRate));
    near(row.everyQuarterCeiling, limit);
    near(row.roomVsPeerBp, (limit - custom.base.depositRate) * 100);
    const meets = path.quarters.filter(q => {
      const expense = custom.base.deposits * (custom.base.depositRate - q.depositRate) / 100 * q.yearFraction;
      const targetIncome = custom.base.assets * path.targetNim / 100 * q.yearFraction;
      return q.nii - expense >= targetIncome - 1e-8;
    });
    assert.equal(row.quartersMeetingTarget, meets.length);
  }
  for (const shockBp of [-100, 0, 100]) {
    const scenario = analyze(bank, markets, { shockBp });
    assert.deepEqual(scenario.validation, score);
    // A constant rate at the weighted average of the quarterly ceilings
    // hits the four-quarter target. The minimum ceiling hits every quarter.
    const atAverageCeiling = matchPeerRate(scenario, scenario.summary.maxDepositRate);
    near(atAverageCeiling.nim, scenario.targetNim);
    const atTightestCeiling = matchPeerRate(scenario, atAverageCeiling.everyQuarterCeiling);
    assert.equal(atTightestCeiling.quartersMeetingTarget, 4);
    near(Math.min(...atTightestCeiling.quarters.map(q => q.targetGapBp)), 0);
    for (const q of atAverageCeiling.quarters) {
      near(q.targetGapBp, (q.maxDepositRate - q.peerRate) * scenario.base.deposits / scenario.base.assets * 100);
    }
  }
}
const flatMarkets = {quarters: markets.quarters.map(q => ({...q, sofr: 4, twoYear: 4}))};
assert.equal(backtest(sofi, flatMarkets).winner, "tie");
const thin = backtest({quarters: sofi.quarters.slice(0, 4)}, markets);
assert.equal(thin.sampleCount, 0);
assert.equal(thin.winner, null);
assert.equal(thin.baselineMaeBp, null);
const complete = backtest(sofi, markets);
const missingMarketPeriod = complete.rows.at(-2).period;
const incomplete = backtest(sofi, {quarters: markets.quarters.filter(q => q.period !== missingMarketPeriod)});
assert.deepEqual(incomplete.rows, complete.rows.slice(0, -2));
console.log("All-bank historical tests passed, including held-out outcomes, missing rates and ties.");
console.log("Peer-match expense, margin and binding-quarter checks passed.");
const comparison = compareRatePaths(flat, 3.62);
assert.equal(comparison.length, 3);
assert.deepEqual(comparison.map(path => path.matchedNim.toFixed(2)), ["5.50", "5.70", "5.89"]);
const flatPath = comparison.find(path => path.shockBp === 0);
near(flatPath.everyQuarterCeiling, 3.07);
near(flatPath.roomVsPeerBp, -55);
assert.equal(flatPath.quartersMeetingTarget, 0);
assert.equal(compareRatePaths(flat, 3.07)[1].quartersMeetingTarget, 4);
const negative = analyze(sofi, markets, {targetNim: 25});
assert.ok(compareRatePaths(negative, 0).every(path => path.everyQuarterCeiling < 0 && path.quartersMeetingTarget === 0));
const noPeers = compareRatePaths(flat);
assert.ok(noPeers.every(path => path.quartersMeetingTarget === null && path.roomVsPeerBp === null));
assert.deepEqual(noPeers.map(path => path.everyQuarterCeiling), comparison.map(path => path.everyQuarterCeiling));
const newQuotes = {...markets, latest: {sofr: {value: 7}, twoYear: {value: 8}}};
assert.deepEqual(compareRatePaths(analyze(sofi, newQuotes), 3.62), comparison);
const newFiling = {...flat.base, period: "2026Q4", depositRate: flat.base.depositRate + 0.15};
const updated = analyze({...sofi, quarters: [...sofi.quarters, newFiling]}, markets);
assert.equal(updated.quarters[0].period, "2027Q1");
near(compareRatePaths(updated, 3.62)[1].roomVsPeerBp, flatPath.roomVsPeerBp + 15);
console.log("Four-quarter path comparisons passed for all banks, including custom shocks and filing and quote changes.");
