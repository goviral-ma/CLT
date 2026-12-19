export { Rational } from './rational.js';
export { parseUnit, formatUnit, combineUnits, sameUnits } from './units.js';
export { validate, evaluate, prettyPrint, KernelError } from './expression.js';
export type { Variables, ExpressionType, EvaluationResult, ValidationResult, ValidationIssue } from './expression.js';
export { prove, checkSat, shutdownKernel } from './solver.js';
export type { SolverResult, SolverOptions } from './solver.js';

/** Reserved adapters explicitly refuse work until semantics and authorization are implemented. */
export function optimize(..._inputs: unknown[]) {
  return { result: 'unsupported' as const, backend: 'none', backend_version: '0.1.0', duration_ms: 0, assumptions: [], evidence: [], limitations: ['Optimization adapter is not implemented; no optimum was computed.'] };
}
export function simulate(..._inputs: unknown[]) {
  return { result: 'unsupported' as const, backend: 'none', backend_version: '0.1.0', duration_ms: 0, assumptions: [], evidence: [], limitations: ['Simulation adapter is not implemented. Use evaluate for a deterministic expression at supplied inputs.'] };
}
export function executeApprovedPlan(..._inputs: unknown[]) {
  return { result: 'unsupported' as const, backend: 'none', backend_version: '0.1.0', duration_ms: 0, assumptions: [], evidence: [], limitations: ['Effectful execution adapters and authorization are not implemented; no action was executed.'] };
}
export { maximizeFinite, reachability } from './finite.js';
export { compareGuards } from './revision.js';
export { traceSteps } from './trace.js';
