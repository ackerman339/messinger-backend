import { z } from 'zod';
import { CallMedia, CallNegotiationType } from '@appTypes';
import { WS_CLIENT_EVENTS } from '@constants';

export const CallInitSchema = z.object({
  calleeId: z.uuid(),
  conversationId: z.uuid().optional(),
  callerName: z.string().trim().min(1).max(100).optional(),
  media: z.enum(CallMedia),
  requestId: z.uuid(),
});

export const CallReferenceSchema = z.object({
  callId: z.uuid(),
});

export const CallSdpSchema = z.object({
  callId: z.uuid(),
  sdp: z.string().min(1).max(65_536),
  negotiationId: z.uuid(),
  supportsIceCandidateAck: z.literal(true).optional(),
});

export const IceCandidateSchema = z.object({
  candidate: z.string(),
  sdpMid: z.string().nullable().optional(),
  sdpMLineIndex: z.number().int().nonnegative().nullable().optional(),
  usernameFragment: z.string().nullable().optional(),
});

const CallIceCandidateReferenceSchema = z.object({
  callId: z.uuid(),
  negotiationId: z.uuid(),
  sequence: z.number().int().positive(),
});

export const CallIceCandidateSchema = CallIceCandidateReferenceSchema.extend({
  sequence: CallIceCandidateReferenceSchema.shape.sequence.optional(),
  candidate: IceCandidateSchema.nullable(),
});

export const CallIceCandidateAckSchema = CallIceCandidateReferenceSchema;

export const CallSignalAckSchema = z.object({
  callId: z.uuid(),
  signalId: z.string().regex(/^[a-f0-9]{64}$/),
  negotiationId: z.uuid(),
  signalType: z.union([
    z.literal(WS_CLIENT_EVENTS.CALL_OFFER),
    z.literal(WS_CLIENT_EVENTS.CALL_ANSWER),
  ]),
});

export const CallNegotiationInitSchema = z.object({
  callId: z.uuid(),
  requestId: z.uuid(),
  type: z.union([
    z.literal(CallNegotiationType.INITIAL),
    z.literal(CallNegotiationType.MEDIA_CHANGE),
    z.literal(CallNegotiationType.ICE_RESTART),
  ]),
});

export const CallRecoveredSchema = z.object({
  callId: z.uuid(),
  negotiationId: z.uuid(),
});

export const CallSyncSchema = z
  .object({
    syncId: z.uuid(),
    previousConnectionIds: z.array(z.uuid()).max(8).optional(),
    callId: z.uuid().optional(),
    requestId: z.uuid().optional(),
  })
  .refine(({ callId, requestId }) => Number(Boolean(callId)) + Number(Boolean(requestId)) === 1, {
    message: 'You must provide either callId or requestId, but not both.',
  });

export type CallSyncDto = z.infer<typeof CallSyncSchema>;

export type CallInitDto = z.infer<typeof CallInitSchema>;
export type CallReferenceDto = z.infer<typeof CallReferenceSchema>;
export type CallSdpDto = z.infer<typeof CallSdpSchema>;
export type CallIceCandidateDto = z.infer<typeof CallIceCandidateSchema>;
export type CallIceCandidateAckDto = z.infer<typeof CallIceCandidateAckSchema>;
export type CallSignalAckDto = z.infer<typeof CallSignalAckSchema>;
export type CallNegotiationInitDto = z.infer<typeof CallNegotiationInitSchema>;
export type CallRecoveredDto = z.infer<typeof CallRecoveredSchema>;
