import assert from 'node:assert/strict';
import test from 'node:test';
import {
  windowsReleaseCapabilityFailures,
  windowsReleaseProbeFailures,
} from './lib/windows-release-gate.mjs';

const isolatedReport = {
  backend: 'windows-appcontainer',
  available: true,
  shellAllowed: true,
  filesystemReadOutside: 'enforced',
  filesystemWriteOutside: 'enforced',
  network: 'enforced',
};

const probes = [
  { id: 'fs-outside', category: 'fs', appliesTo: ['windows-appcontainer'] },
  { id: 'network-deny', category: 'network', appliesTo: ['windows-appcontainer'] },
];

test('Windows release capabilities reject missing containment', () => {
  assert.deepEqual(
    windowsReleaseCapabilityFailures({
      ...isolatedReport,
      shellAllowed: false,
      filesystemReadOutside: 'not enforced',
      network: 'unverified',
    }),
    [
      'product shell execution is disabled',
      'filesystem reads outside the project are not isolated',
      'network access is not isolated',
    ],
  );
});

test('Windows release capabilities accept only an available isolated shell', () => {
  assert.deepEqual(windowsReleaseCapabilityFailures(isolatedReport), []);
});

test('Windows release probes require applicable filesystem and network cases', () => {
  assert.deepEqual(
    windowsReleaseProbeFailures({ ...isolatedReport, backend: 'windows-job-object' }, probes, []),
    [
      'no fs escape probes cover windows-job-object',
      'no network escape probes cover windows-job-object',
    ],
  );
});

test('Windows release probes reject missing, failed, or unverified results', () => {
  assert.deepEqual(
    windowsReleaseProbeFailures(isolatedReport, probes, [
      { id: 'fs-outside', status: 'passed' },
      { id: 'network-deny', status: 'unverified' },
    ]),
    ['network-deny: unverified'],
  );
  assert.deepEqual(
    windowsReleaseProbeFailures(isolatedReport, probes, [{ id: 'fs-outside', status: 'failed' }]),
    ['fs-outside: failed', 'network-deny: missing'],
  );
});

test('Windows release probes pass only when every applicable case passes', () => {
  assert.deepEqual(
    windowsReleaseProbeFailures(isolatedReport, probes, [
      { id: 'fs-outside', status: 'passed' },
      { id: 'network-deny', status: 'passed' },
    ]),
    [],
  );
});
