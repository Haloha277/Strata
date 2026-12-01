import { handleApiRequest } from '../../worker/app';
import type { WorkerEnv } from '../../worker/types';

export const onRequest = async (context: { request: Request; env: WorkerEnv }): Promise<Response> => {
  return handleApiRequest(context.request, context.env);
};
