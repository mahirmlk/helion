import { type DoctorOptions, formatReport, runDoctor } from './doctor.js';

export type DoctorFlags = {
  cwd: string;
  provider?: string[];
};

export async function runDoctorCli(flags: DoctorFlags): Promise<void> {
  const opts: DoctorOptions = {
    cwd: flags.cwd,
    ...(flags.provider && flags.provider.length > 0 ? { providers: flags.provider } : {}),
  };
  const report = await runDoctor(opts);
  process.stdout.write(`${formatReport(report)}\n`);
  if (!report.ok) {
    process.exitCode = 1;
  }
}
