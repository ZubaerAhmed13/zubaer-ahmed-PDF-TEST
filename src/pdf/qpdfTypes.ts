import type { InputFile, OperationProgress, OperationResult } from './types';

export type QpdfOperation = 'protect' | 'unlock' | 'repair';

export interface QpdfRequest {
  requestId: string;
  operation: QpdfOperation;
  file: InputFile;
  password: string;
  restrictions?: QpdfRestrictions;
}
/** Limits that PDF programs apply for readers who do not know the permissions password. */
export interface QpdfRestrictions { ownerPassword: string; print: 'full' | 'low' | 'none'; edit: 'all' | 'annotate' | 'form' | 'none'; copy: boolean }

export type QpdfResponse =
  | { requestId: string; type: 'progress'; progress: OperationProgress }
  | { requestId: string; type: 'result'; result: OperationResult }
  | { requestId: string; type: 'error'; error: { code: string; message: string; detail?: string } };
