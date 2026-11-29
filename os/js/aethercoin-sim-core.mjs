// Deterministic educational model of Biozoe baseline issuance + demurrage.
// Mirrors protocol/simulation/biozoe-sim.mjs at the pinned commit, but takes
// the reference policy module and genesis seed as inputs so the browser can
// load the exact upstream files after verifying their SHA-256 pins.
// Integer (BigInt) arithmetic in atto-units, like upstream. No randomness.
const EPOCH_LIMIT = 50 * 366; // keep the browser responsive (≤ 50 years of daily epochs)

export function parameters(seed, overrides = {}) {
  const exponent = seed.network.native_asset.display_exponent;
  const unit = 10n ** BigInt(exponent);
  const issuance = overrides.issuanceWhole != null ? BigInt(Math.round(overrides.issuanceWhole * 10000)) * unit / 10000n
    : BigInt(seed.monetary_policy.universal_issuance_aatc_per_eligible_identity_per_epoch);
  const demurragePpm = overrides.demurragePpm != null ? overrides.demurragePpm : seed.monetary_policy.demurrage_ppm_per_epoch;
  return { exponent, unit, issuance, demurragePpm, epochSeconds: seed.epochs.seconds, symbol: seed.network.native_asset.symbol || 'ATC' };
}

export function format(value, p) {
  const whole = value / p.unit;
  const fraction = (value % p.unit).toString().padStart(p.exponent, '0').slice(0, 4);
  return `${whole}.${fraction}`;
}

export function epochsFor(years, p) { return Math.round((years * 365.2425 * 86400) / p.epochSeconds); }

export function runScenario(policy, seed, { years = 10, issuanceWhole, demurragePpm, samples = 60 } = {}) {
  const p = parameters(seed, { issuanceWhole, demurragePpm });
  const days = epochsFor(years, p);
  if (days > EPOCH_LIMIT) throw new RangeError(`at most ${EPOCH_LIMIT} epochs`);
  const twoYears = Math.round((2 * 365.2425 * 86400) / p.epochSeconds);
  const joins = [
    { label: 'genesis-era participant', epoch: 0 },
    { label: 'participant joining after 2 years', epoch: Math.round(days * 0.2) },
    { label: 'participant joining halfway through scenario', epoch: Math.round(days * 0.5) },
    { label: 'participant joining with 2 years remaining', epoch: Math.max(0, days - twoYears) },
  ];
  // One pass over epochs; each cohort accrues from its join epoch.
  const balances = joins.map(() => 0n);
  const step = Math.max(1, Math.floor(days / samples));
  const series = joins.map(() => []);
  for (let epoch = 0; epoch < days; epoch += 1) {
    joins.forEach((j, i) => {
      if (epoch >= j.epoch) balances[i] = policy.applyDemurrage(balances[i] + p.issuance, p.demurragePpm);
    });
    if (epoch % step === 0 || epoch === days - 1) joins.forEach((_, i) => series[i].push([epoch + 1, balances[i]]));
  }
  const equilibrium = policy.passiveEquilibriumApprox({ issuancePerEpoch: p.issuance, demurragePpmPerEpoch: p.demurragePpm });
  return {
    params: p, days, years,
    results: joins.map((j, i) => ({ ...j, balance: balances[i], activeEpochs: days - j.epoch })),
    equilibrium, series,
  };
}
