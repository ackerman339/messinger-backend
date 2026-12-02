import { locationStopHandler, locationUpdateHandler } from './handlers/location';
import { createEventDispatcher } from './dispatcher';
import { WS_CLIENT_EVENTS, WS_SERVER_EVENTS } from '@constants';
import { requireAuthentication } from './authenticate-guard';
import { sendMessage } from './send-message';

import {
  PrivateMessageDto,
  MessageDeliveryDto,
  InviteGroupMemberDto,
  GroupInvitationDto,
  GroupMessageDto,
  TypingDto,
  CallInitDto,
  CallReferenceDto,
  CallSdpDto,
  CallIceCandidateDto,
  CallIceCandidateAckDto,
  CallSignalAckDto,
  CallNegotiationInitDto,
  CallRecoveredDto,
  CallSyncDto,
  UserPresenceOnlineDto,
} from '@dtos';

import {
  privateMessageHandler,
  groupMessageHandler,
  messageDeliveryHandler,
  inviteGroupMemberHandler,
  acceptGroupInvitationHandler,
  rejectGroupInvitationHandler,
  typingStartHandler,
  callInitHandler,
  callAcceptHandler,
  callRejectHandler,
  callEndHandler,
  callOfferHandler,
  callAnswerHandler,
  callIceCandidateHandler,
  callTimeoutHandler,
  callSignalAckHandler,
  callConnectedHandler,
  callNegotiationInitHandler,
  callRecoveredHandler,
  callSyncHandler,
  presenceOnlineHandler,
} from './handlers';

/**
 * Registers all WebSocket event handlers.
 */
export function registerEventHandlers() {
  const dispatcher = createEventDispatcher();
  dispatcher.register(WS_CLIENT_EVENTS.LOCATION_UPDATE, locationUpdateHandler);
  dispatcher.register(WS_CLIENT_EVENTS.LOCATION_STOP, locationStopHandler);

  dispatcher.register(WS_CLIENT_EVENTS.WS_PING, async ({ connection }) => {
    requireAuthentication(connection);
    sendMessage(connection, { type: WS_SERVER_EVENTS.WS_PONG, data: null });
  });

  dispatcher.register<PrivateMessageDto>(
    WS_CLIENT_EVENTS.SEND_PRIVATE_MESSAGE,
    privateMessageHandler
  );

  dispatcher.register<MessageDeliveryDto>(
    WS_CLIENT_EVENTS.MESSAGE_DELIVERED,
    messageDeliveryHandler
  );

  dispatcher.register<MessageDeliveryDto>(WS_CLIENT_EVENTS.MESSAGE_READ, messageDeliveryHandler);

  dispatcher.register<InviteGroupMemberDto>(
    WS_CLIENT_EVENTS.GROUP_INVITE_MEMBER,
    inviteGroupMemberHandler
  );

  dispatcher.register<GroupInvitationDto>(
    WS_CLIENT_EVENTS.GROUP_INVITATION_ACCEPT,
    acceptGroupInvitationHandler
  );

  dispatcher.register<GroupInvitationDto>(
    WS_CLIENT_EVENTS.GROUP_INVITATION_REJECT,
    rejectGroupInvitationHandler
  );

  dispatcher.register<GroupMessageDto>(WS_CLIENT_EVENTS.SEND_GROUP_MESSAGE, groupMessageHandler);
  dispatcher.register<TypingDto>(WS_CLIENT_EVENTS.TYPING_START, typingStartHandler);
  dispatcher.register<TypingDto>(WS_CLIENT_EVENTS.TYPING_STOP, typingStartHandler);
  dispatcher.register<UserPresenceOnlineDto>(
    WS_CLIENT_EVENTS.PRESENCE_ONLINE,
    presenceOnlineHandler
  );

  // Call events
  dispatcher.register<CallInitDto>(WS_CLIENT_EVENTS.CALL_INIT, callInitHandler);
  dispatcher.register<CallReferenceDto>(WS_CLIENT_EVENTS.CALL_ACCEPT, callAcceptHandler);
  dispatcher.register<CallReferenceDto>(WS_CLIENT_EVENTS.CALL_REJECT, callRejectHandler);
  dispatcher.register<CallReferenceDto>(WS_CLIENT_EVENTS.CALL_END, callEndHandler);
  dispatcher.register<CallSdpDto>(WS_CLIENT_EVENTS.CALL_OFFER, callOfferHandler);
  dispatcher.register<CallSdpDto>(WS_CLIENT_EVENTS.CALL_ANSWER, callAnswerHandler);
  dispatcher.register<CallSignalAckDto>(WS_CLIENT_EVENTS.CALL_SIGNAL_ACK, callSignalAckHandler);
  dispatcher.register<CallReferenceDto>(WS_CLIENT_EVENTS.CALL_TIMEOUT, callTimeoutHandler);
  dispatcher.register<CallReferenceDto>(WS_CLIENT_EVENTS.CALL_CONNECTED, callConnectedHandler);
  dispatcher.register<CallRecoveredDto>(WS_CLIENT_EVENTS.CALL_RECOVERED, callRecoveredHandler);
  dispatcher.register<CallSyncDto>(WS_CLIENT_EVENTS.CALL_SYNC, callSyncHandler);
  dispatcher.register<CallIceCandidateDto>(
    WS_CLIENT_EVENTS.CALL_ICE_CANDIDATE,
    callIceCandidateHandler
  );
  dispatcher.register<CallIceCandidateAckDto>(
    WS_CLIENT_EVENTS.CALL_ICE_CANDIDATE_ACK,
    callIceCandidateHandler
  );
  dispatcher.register<CallNegotiationInitDto>(
    WS_CLIENT_EVENTS.CALL_NEGOTIATION_INIT,
    callNegotiationInitHandler
  );

  return dispatcher;
}
