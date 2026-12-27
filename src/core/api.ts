/** Commands the dashboard sends to the background. */
import type { ProviderId } from '../types';
import type { Orchestrator } from './orchestrator';

type Methods =
  | 'startRun' | 'followUp' | 'resume' | 'retry' | 'runAsChat' | 'recheck' | 'cancel' | 'answer' | 'focus' | 'deleteRun' | 'forgetRun' | 'saveAnswer';

export const API_METHODS: Methods[] = [
  'startRun', 'followUp', 'resume', 'retry', 'runAsChat', 'recheck', 'cancel', 'answer', 'focus', 'deleteRun', 'forgetRun', 'saveAnswer',
];

export type ApiRequest =
  | { type: 'api'; method: Methods; args: unknown[] }
  | { type: 'api'; method: 'probe' | 'checkSignIn'; args: [ProviderId] };

export type SignIn = 'signed in' | 'signed out' | 'captcha' | 'unknown';

export type ApiResponse = { ok: true; value: unknown } | { ok: false; error: string };

export type Api = { [M in Methods]: (...args: Parameters<Orchestrator[M]>) => ReturnType<Orchestrator[M]> } & {
  probe(provider: ProviderId): Promise<unknown>;
  checkSignIn(provider: ProviderId): Promise<SignIn>;
};
