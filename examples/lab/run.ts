import { shutdownKernel } from '@clt/verification';
import { experiments } from './experiments.js';

try {
  const report = await experiments();
  if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 2));
  else {
    for (const { id, result } of report.checks)
      console.log(
        id,
        result.result,
        'value' in result ? result.value : 'counterexample' in result ? result.counterexample : '',
      );
    console.log(
      'Joint → separate',
      report.change.relation,
      report.change.transfer,
      report.change.addedSafety.counterexample,
    );
    console.log('Two small steps', report.small.result, report.small.trace.at(-1));
    console.log('One large step', report.large.result, report.large.trace.at(-1));
    console.log('Production', report.production);
    console.log('Network', report.network);
    console.log('Protocol', report.protocol);
  }
} finally {
  await shutdownKernel();
}
