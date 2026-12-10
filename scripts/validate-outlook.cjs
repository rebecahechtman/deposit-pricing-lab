"use strict";

const fs = require("node:fs");
const {analyze, compareRatePaths, matchPeerRate} = require("../model.js");
const data = JSON.parse(fs.readFileSync(0, "utf8"));
const scores = new Map();
for (const bank of data.banks) {
  const scenario = analyze(bank, data.markets);
  if (!scenario.validation.sampleCount || !Number.isFinite(scenario.validation.maeBp) ||
      !Number.isFinite(scenario.validation.baselineMaeBp)) {
    throw Error(bank.id + " has no usable historical accuracy check");
  }
  const peers = data.banks.filter(other => other.id !== bank.id);
  const peerHistory = peers.map(other => new Map(other.quarters.map(q => [q.period, q.depositRate])));
  const shared = [...bank.quarters].reverse().find(q => peerHistory.every(p => p.has(q.period)));
  if (!shared) throw Error(bank.id + " has no shared peer quarter");
  const peerRate = peerHistory.reduce((sum, p) => sum + p.get(shared.period), 0) / peers.length;
  for (const path of compareRatePaths(scenario, peerRate)) {
    const outlook = analyze(bank, data.markets, {shockBp: path.shockBp});
    const match = matchPeerRate(outlook, peerRate);
    if (outlook.quarters.length !== 4 || ![outlook.summary.nim, outlook.summary.nii, path.roomVsPeerBp,
        path.everyQuarterCeiling, path.matchedNim, match.nim].every(Number.isFinite) ||
        Math.abs(path.matchedNim - match.nim) > 1e-8 ||
        path.quartersMeetingTarget !== match.quartersMeetingTarget ||
        Math.abs(path.everyQuarterCeiling - match.everyQuarterCeiling) > 1e-8) {
      throw Error(bank.id + " failed the four-quarter pricing check");
    }
  }
  scores.set(bank.id, scenario.validation.sampleCount);
}
if (scores.size !== 16) throw Error("Expected 16 distinct banks");
