import type { InputFile, OperationProgress, OperationResult, WorkerOperation, WorkerRequest } from './types';
import { validateInputBudget } from './resourceBudget';
import { taskWorker } from './taskWorker';
export interface RunningOperation { result:Promise<OperationResult>; cancel:()=>void }
/** These work through every page and report progress on the way. */
const longWork=new Set<WorkerOperation>(['redact']);
export function runWorkerOperation(operation:WorkerOperation,files:InputFile[],options:Record<string,unknown>,onProgress:(p:OperationProgress)=>void):RunningOperation {
  validateInputBudget(files.map(file=>file.buffer.byteLength));
  const request:WorkerRequest={requestId:crypto.randomUUID(),operation,files,options};
  return taskWorker(()=>new Worker(new URL('../workers/pdf.worker.ts',import.meta.url),{type:'module',name:`docflow-${operation}`}),request,files.map(file=>file.buffer),onProgress,longWork.has(operation)?600000:undefined);
}
