/**
 * One turn of the tutor beside an activity (activity.ts).
 *
 * This is not a lesson turn: there is no plan, no board, no tools and no close. One model call, its words streamed,
 * the exchange added to the history. The lesson engine (turn.ts) is not involved, so nothing of a lesson's pacing,
 * board checks or summary can reach a child who is in the middle of someone else's activity.
 */
import type Anthropic from '@anthropic-ai/sdk';
import { getModelClient } from '../ai/model-registry';
import { v2ActivityBlock, v2ActivityFacts, v2ActivityPart, V2_ACTIVITY_CONSTITUTION, type V2ActivityReport } from './activity';
import { heardAsWords } from './heard';
import type { V2Session, V2State, V2TurnResult } from './types';

const CACHE = { type: 'ephemeral' as const, ttl: '1h' as const };
/** The history sent: the last exchanges. A session beside an activity can run long, and old hints are of no use. */
export const V2_ACTIVITY_HISTORY = 40;

export type V2ActivityModelCall = (params: Anthropic.MessageCreateParamsNonStreaming, onText?: (delta: string) => void, signal?: AbortSignal) => Promise<Anthropic.Message>;

const defaultCall: V2ActivityModelCall = async (params, onText, signal) => {
  const { client, model } = getModelClient('brain');
  const stream = client.messages.stream({ ...params, model: params.model || model }, signal ? { signal } : undefined);
  if (onText) stream.on('text', (delta) => onText(delta));
  return stream.finalMessage();
};

export interface V2ActivityTurnInput {
  session: V2Session;
  state: V2State;
  studentSaid: string | null;
  report: V2ActivityReport;
  resumed?: boolean;
  /** No one spoke: the turn exists because the session is nearly out of time (useV2Turns). */
  timeCheck?: boolean;
  nowMs?: number;
  callModel?: V2ActivityModelCall;
  onText?: (delta: string) => void;
  signal?: AbortSignal;
}

/** What the model is sent for this turn (exported for the tests). */
export function v2ActivityRequest(input: V2ActivityTurnInput): { system: Anthropic.TextBlockParam[]; messages: Anthropic.MessageParam[]; studentText: string } {
  const { session, state, report } = input;
  const nowMs = input.nowMs ?? Date.now();
  const opening = !state.history.length && input.studentSaid === null;
  const said = input.studentSaid !== null && session.mode === 'voice' ? heardAsWords(input.studentSaid) : input.studentSaid;
  const studentText = said !== null ? said : v2ActivityBlock(session, report, opening, input.resumed, input.timeCheck);
  const facts = v2ActivityFacts(report, Math.max(0, Math.round((nowMs - state.startedAtMs) / 60000)));
  // The history always starts on a user turn.
  let past = state.history.slice(-V2_ACTIVITY_HISTORY);
  while (past.length && past[0]!.role !== 'user') past = past.slice(1);
  return {
    system: [
      { type: 'text', text: V2_ACTIVITY_CONSTITUTION, cache_control: CACHE },
      { type: 'text', text: v2ActivityPart(session), cache_control: CACHE },
    ],
    messages: [...past, { role: 'user', content: [{ type: 'text', text: studentText }, { type: 'text', text: facts }] }],
    studentText,
  };
}

export async function runV2ActivityTurn(input: V2ActivityTurnInput): Promise<V2TurnResult> {
  const t0 = Date.now();
  const state: V2State = structuredClone(input.state);
  const { system, messages, studentText } = v2ActivityRequest(input);
  let firstTextMs: number | null = null;
  const response = await (input.callModel ?? defaultCall)({
    model: '', max_tokens: 1500, thinking: { type: 'adaptive' }, output_config: { effort: 'low' }, system, messages,
  } as unknown as Anthropic.MessageCreateParamsNonStreaming, (delta) => { if (firstTextMs === null) firstTextMs = Date.now() - t0; input.onText?.(delta); }, input.signal);
  const spoken = response.content.map((b) => (b.type === 'text' ? b.text : '')).join('').trim();
  // An exchange is kept whole or not at all: the history alternates.
  if (spoken) state.history = [...state.history, { role: 'user', content: [{ type: 'text', text: studentText }] }, { role: 'assistant', content: [{ type: 'text', text: spoken }] }];
  return {
    spoken, toolCalls: [], state,
    usage: { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens, cacheReadTokens: response.usage.cache_read_input_tokens ?? 0, cacheCreationTokens: response.usage.cache_creation_input_tokens ?? 0, model: response.model || undefined },
    firstTextMs, totalMs: Date.now() - t0, modelCalls: 1,
  };
}
