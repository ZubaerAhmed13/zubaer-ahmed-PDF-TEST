/// <reference lib="webworker" />
import { addPageNumbers, addWatermark, extractPages, fillForms, imagesToPdf, inspectForms, mergePdf, organizePdf, removePages, rotatePdf, splitPdf } from '../pdf/core';
import { recompressPdfImages } from '../pdf/imageRecompression';
import { cropPdf, editMetadata, annotatePdf, signPdfVisually } from '../pdf/essentialEdits';
import { addImageWatermark } from '../pdf/imageWatermark';
import { metadata } from '../pdf/metadata';
import { createFormFields } from '../pdf/formCreation';
import { salvage } from '../pdf/salvage';
import { normalizePdfError } from '../pdf/errors';
import type { OperationResult, WorkerRequest, WorkerResponse } from '../pdf/types';

import { inspectDocument } from '../pdf/documentInspection';
import { inspectDirectEdit } from '../pdf/directEdit';
import {applyEditorChanges,inspectNativeContent,previewNativeContent} from '../pdf/nativeEditing';
import { detectFormFields, findRedactions, redactContent } from '../pdf/redaction';
import { preflightWorkflow } from '../workflows/workflowPreflight';
import type { WorkflowStep } from '../workflows/workflowEngine';

const handlers = {
  'workflow-preflight': async (files: import('../pdf/types').InputFile[], options: Record<string, unknown>): Promise<OperationResult> => ({ outputs: [], info: { preflight: JSON.stringify(await preflightWorkflow(files[0]!.buffer, options.steps as WorkflowStep[])) } }),
  salvage,
  'document-inspect': async (files: import('../pdf/types').InputFile[]): Promise<OperationResult> => ({ outputs: [], info: { inspection: JSON.stringify(await inspectDocument(files[0]!.buffer)) } }),
  'direct-edit': applyEditorChanges,
  'direct-edit-inspect': inspectDirectEdit,
  'native-edit-inspect': inspectNativeContent,
  'native-edit-preview': previewNativeContent,
  merge: mergePdf,
  split: splitPdf,
  'remove-pages': removePages,
  'extract-pages': extractPages,
  organize: organizePdf,
  rotate: rotatePdf,
  'page-numbers': addPageNumbers,
  watermark: addWatermark,
  'watermark-image': addImageWatermark,
  'images-to-pdf': imagesToPdf,
  metadata,
  'forms-inspect': inspectForms,
  'forms-fill': fillForms,
  'forms-create': createFormFields,
  'redact': redactContent,
  'redact-find': findRedactions,
  'forms-detect': detectFormFields,
  crop: cropPdf,
  'metadata-edit': editMetadata,
  annotate: annotatePdf,
  'sign-visual': signPdfVisually,
  optimize: recompressPdfImages
} as const;

self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  const handler = handlers[request.operation];
  void (async () => {
    if (!['workflow-preflight','salvage','document-inspect','images-to-pdf','metadata'].includes(request.operation)) for (const file of request.files) if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) await inspectDocument(file.buffer);
    return handler(request.files, request.options, (operationProgress) => {
    const response: WorkerResponse = { requestId: request.requestId, type: 'progress', progress: operationProgress };
    self.postMessage(response);
  });
  })().then((result: OperationResult) => {
    const response: WorkerResponse = { requestId: request.requestId, type: 'result', result };
    const transfers = result.outputs.map((output) => output.buffer);
    self.postMessage(response, { transfer: transfers });
  }).catch((error: unknown) => {
    const response: WorkerResponse = { requestId: request.requestId, type: 'error', error: normalizePdfError(error) };
    self.postMessage(response);
  });
});

export {};
