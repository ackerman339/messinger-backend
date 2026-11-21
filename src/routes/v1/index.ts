import { Router } from 'express';
import { statusRouter } from './statuses';
import { contactRouter } from '@controllers/contact.controller';
import { profileRouter } from '@controllers/profile.controller';
import { UserRole } from '@appTypes';
import { validateDTO, authenticate, authorize } from '@middlewares';

import {
  signUpSchema,
  signInSchema,
  CreateGroupSchema,
  LeaveGroupSchema,
  TransferOwnershipSchema,
  DeleteConversationSchema,
  GetConversationMessagesSchema,
  RemoveMemberSchema,
  UploadSchema,
  DownloadSchema,
  ForwardAttachmentsSchema,
  GetUserByCodeSchema,
  AdminSchema,
  UserSchema,
  ListUserMessagesSchema,
  ListUsersSchema,
  ListConversationsSchema,
  MobilePushSubscriptionSchema,
  MobilePushUnsubscriptionSchema,
  WebPushSubscriptionSchema,
  WebPushUnsubscriptionSchema,
  DeleteMessagesSchema,
  ResetUnreadMessagesCountSchema,
  RequestConnectionSchema,
  CallHistorySchema,
  DeleteCallHistorySchema,
} from '@dtos';

import {
  createUser,
  signin,
  logout,
  mobileSignin,
  createGroup,
  leaveGroup,
  transferGroupOwnership,
  deleteGroup,
  deletePrivateConversation,
  getConversationsBootstrap,
  getConversationMessages,
  removeGroupMember,
  getMe,
  processUpload,
  downloadAttachment,
  prepareForwardedAttachments,
  getUserByCode,
  createAdmin,
  adminSignIn,
  restoreUserLoginKey,
  deleteUser,
  deleteAmin,
  listUsers,
  listUserConversations,
  listConversationMessages,
  listAdmins,
  subscribeMobile,
  unsubscribeMobile,
  subscribeWeb,
  unsubscribeWeb,
  deleteMessages,
  resetUnreadMessagesCount,
  updateAdminPassword,
  requestUserConnection,
  emptyMessages,
  getTurnCredentials,
  getCallsHistory,
  deleteCallHistory,
  deleteAllCallHistory,
} from '@controllers';

const router = Router();

// Authentication and authorization endpoints
router.post('/sign-in', validateDTO(signInSchema), signin);
router.post('/mobile/sign-in', validateDTO(signInSchema), mobileSignin);
router.post('/logout', authenticate, logout);
router.get('/me', authenticate, getMe);
router.use(profileRouter);
router.use('/contacts', contactRouter);
router.use('/statuses', statusRouter);
router.post('/refresh', authenticate, (_req, res) => {
  res.sendStatus(204);
});

// Files uploads
router.post(
  '/upload',
  authenticate,
  authorize(UserRole.USER),
  validateDTO(UploadSchema),
  processUpload
);

router.post(
  '/attachments/forward',
  authenticate,
  authorize(UserRole.USER),
  validateDTO(ForwardAttachmentsSchema),
  prepareForwardedAttachments
);

router.get(
  '/download',
  authenticate,
  authorize(UserRole.USER, UserRole.ADMIN, UserRole.SUPER_ADMIN),
  validateDTO(DownloadSchema),
  downloadAttachment
);

// User endpoints
router.get(
  '/user-code',
  authenticate,
  authorize(UserRole.USER),
  validateDTO(GetUserByCodeSchema),
  getUserByCode
);

// Conversation endpoints
router.get(
  '/conversation-list',
  authenticate,
  authorize(UserRole.USER),
  validateDTO(ListConversationsSchema),
  getConversationsBootstrap
);

router.post(
  '/conversation/leave-group',
  authenticate,
  authorize(UserRole.USER),
  validateDTO(LeaveGroupSchema),
  leaveGroup
);
router.get(
  '/conversation/messages',
  authenticate,
  authorize(UserRole.USER),
  validateDTO(GetConversationMessagesSchema),
  getConversationMessages
);

router.post(
  '/conversation/create-group',
  authenticate,
  authorize(UserRole.USER),
  validateDTO(CreateGroupSchema),
  createGroup
);

router.post(
  '/conversation/transfer-ownership',
  authenticate,
  authorize(UserRole.USER),
  validateDTO(TransferOwnershipSchema),
  transferGroupOwnership
);

router.post(
  '/conversation/remove-group-member',
  authenticate,
  authorize(UserRole.USER),
  validateDTO(RemoveMemberSchema),
  removeGroupMember
);

router.delete(
  '/conversation/delete-group',
  authenticate,
  authorize(UserRole.USER),
  validateDTO(DeleteConversationSchema),
  deleteGroup
);

router.delete(
  '/conversation/delete-private',
  authenticate,
  authorize(UserRole.USER),
  validateDTO(DeleteConversationSchema),
  deletePrivateConversation
);

router.delete(
  '/conversation/delete-messages',
  authenticate,
  authorize(UserRole.USER),
  validateDTO(DeleteMessagesSchema),
  deleteMessages
);

router.patch(
  '/conversation/reset-unread-messages-count',
  authenticate,
  authorize(UserRole.USER),
  validateDTO(ResetUnreadMessagesCountSchema),
  resetUnreadMessagesCount
);

router.patch(
  '/conversation/empty-messages',
  authenticate,
  authorize(UserRole.USER),
  validateDTO(DeleteConversationSchema),
  emptyMessages
);

// Admin and super admin endpoints
router.post('/admin/sign-in', validateDTO(AdminSchema), adminSignIn);

router.post(
  '/admin/create-admin',
  authenticate,
  authorize(UserRole.SUPER_ADMIN, UserRole.ADMIN),
  validateDTO(AdminSchema),
  createAdmin
);

router.post(
  '/admin/create-user',
  authenticate,
  authorize(UserRole.SUPER_ADMIN, UserRole.ADMIN),
  validateDTO(signUpSchema),
  createUser
);

router.patch(
  '/admin/restore-login-key',
  authenticate,
  authorize(UserRole.SUPER_ADMIN, UserRole.ADMIN),
  validateDTO(UserSchema),
  restoreUserLoginKey
);

router.delete(
  '/admin/delete-user',
  authenticate,
  authorize(UserRole.SUPER_ADMIN, UserRole.ADMIN),
  validateDTO(UserSchema),
  deleteUser
);

router.delete(
  '/admin/delete-admin',
  authenticate,
  authorize(UserRole.SUPER_ADMIN, UserRole.ADMIN),
  validateDTO(UserSchema),
  deleteAmin
);

router.get(
  '/admin/list-admins',
  authenticate,
  validateDTO(ListUsersSchema),
  authorize(UserRole.SUPER_ADMIN, UserRole.ADMIN),
  listAdmins
);

router.get(
  '/admin/list-users',
  authenticate,
  authorize(UserRole.SUPER_ADMIN, UserRole.ADMIN),
  validateDTO(ListUsersSchema),
  listUsers
);

router.get(
  '/admin/list-user-conversations',
  authenticate,
  authorize(UserRole.SUPER_ADMIN, UserRole.ADMIN),
  validateDTO(ListConversationsSchema),
  listUserConversations
);

router.get(
  '/admin/list-conversation-messages',
  authenticate,
  authorize(UserRole.SUPER_ADMIN, UserRole.ADMIN),
  validateDTO(ListUserMessagesSchema),
  listConversationMessages
);

router.patch(
  '/admin/update-password',
  authenticate,
  authorize(UserRole.SUPER_ADMIN, UserRole.ADMIN),
  validateDTO(AdminSchema.pick({ password: true })),
  updateAdminPassword
);

// Push subscription
router.post(
  '/push/subscribe-web',
  authenticate,
  authorize(UserRole.USER),
  validateDTO(WebPushSubscriptionSchema),
  subscribeWeb
);

router.delete(
  '/push/unsubscribe-web',
  authenticate,
  authorize(UserRole.USER),
  validateDTO(WebPushUnsubscriptionSchema),
  unsubscribeWeb
);

router.post(
  '/push/subscribe-mobile',
  authenticate,
  authorize(UserRole.USER),
  validateDTO(MobilePushSubscriptionSchema),
  subscribeMobile
);

router.delete(
  '/push/unsubscribe-mobile',
  authenticate,
  authorize(UserRole.USER),
  validateDTO(MobilePushUnsubscriptionSchema),
  unsubscribeMobile
);

router.post(
  '/push/request-user-connection',
  authenticate,
  authorize(UserRole.USER),
  validateDTO(RequestConnectionSchema),
  requestUserConnection
);

// TURN routes
router.get('/turn/credentials', authenticate, getTurnCredentials);

// Calls
router.get(
  '/call/histories',
  authenticate,
  authorize(UserRole.USER, UserRole.ADMIN, UserRole.SUPER_ADMIN),
  validateDTO(CallHistorySchema),
  getCallsHistory
);

router.delete(
  '/call/histories/:callId',
  authenticate,
  authorize(UserRole.USER, UserRole.ADMIN, UserRole.SUPER_ADMIN),
  validateDTO(DeleteCallHistorySchema),
  deleteCallHistory
);

router.delete(
  '/call/histories',
  authenticate,
  authorize(UserRole.USER, UserRole.ADMIN, UserRole.SUPER_ADMIN),
  deleteAllCallHistory
);

export default router;
