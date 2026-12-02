import { WsHandlers } from '@appTypes';
import { WS_CLIENT_EVENTS, WS_SERVER_EVENTS } from '@constants';
import {
  CallIceCandidateAckDto,
  CallIceCandidateAckSchema,
  CallIceCandidateDto,
  CallIceCandidateSchema,
} from '@dtos';
import { callNegotiationService } from '@services';

import { resolveCallSignalReceiver } from './foward-call-signal';
import { requireAuthentication } from '../authenticate-guard';
import { sendMessage } from '../send-message';

export async function callIceCandidateHandler({
  connection,
  message,
}: WsHandlers<CallIceCandidateDto | CallIceCandidateAckDto>) {
  requireAuthentication(connection);

  const userId = connection.userId;

  if (!userId) {
    return;
  }

  const isAck = message.type === WS_CLIENT_EVENTS.CALL_ICE_CANDIDATE_ACK;
  const data = isAck
    ? CallIceCandidateAckSchema.parse(message.data)
    : CallIceCandidateSchema.parse(message.data);
  const route = await callNegotiationService.iceCandidate(userId, connection.id, data);
  const receiver = await resolveCallSignalReceiver(connection, userId, route, {
    allowUnavailable: data.sequence !== undefined,
  });

  if (!receiver) {
    return;
  }

  sendMessage(receiver, {
    type: isAck ? WS_SERVER_EVENTS.CALL_ICE_CANDIDATE_ACK : WS_SERVER_EVENTS.CALL_ICE_CANDIDATE,
    data,
  });
}
