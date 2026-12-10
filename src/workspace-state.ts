import type { WorkspaceState } from '../shared/types';

export async function readWorkspaceState(): Promise<WorkspaceState> {
  const response = await fetch('/api/state', { signal: AbortSignal.timeout(10000), cache: 'no-store' });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'The workspace could not be loaded.');
  return result;
}
