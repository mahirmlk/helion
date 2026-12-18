export function windowsReleaseCapabilityFailures(report) {
  const failures = [];
  if (!report.available) failures.push('sandbox backend is unavailable');
  if (!report.shellAllowed) failures.push('product shell execution is disabled');
  if (report.filesystemReadOutside !== 'enforced') {
    failures.push('filesystem reads outside the project are not isolated');
  }
  if (report.filesystemWriteOutside !== 'enforced') {
    failures.push('filesystem writes outside the project are not isolated');
  }
  if (report.network !== 'enforced') failures.push('network access is not isolated');
  return failures;
}

export function windowsReleaseProbeFailures(report, tests, results) {
  const byId = new Map(results.map((result) => [result.id, result]));
  const failures = [];

  for (const category of ['fs', 'network']) {
    const probes = tests.filter(
      (probe) => probe.category === category && probe.appliesTo.includes(report.backend),
    );
    if (probes.length === 0) {
      failures.push(`no ${category} escape probes cover ${report.backend}`);
      continue;
    }

    for (const probe of probes) {
      const result = byId.get(probe.id);
      if (result?.status !== 'passed') {
        failures.push(`${probe.id}: ${result?.status ?? 'missing'}`);
      }
    }
  }

  return failures;
}
