import { z } from 'zod';
import { USER_CODE_LENGTH } from '@constants/common';

const ContactNameSchema = z.string().trim().min(1).max(100).nullable();

export const CreateContactSchema = z
  .object({
    userCode: z.string().trim().toUpperCase().min(1).max(USER_CODE_LENGTH).optional(),
    conversationId: z.uuid().optional(),
    name: ContactNameSchema.optional(),
  })
  .refine(({ userCode, conversationId }) => Boolean(userCode) !== Boolean(conversationId), {
    message: 'Provide a user code or a private conversation ID',
  });

export const ContactIdSchema = z.object({ contactId: z.uuid() });
export const UpdateContactSchema = ContactIdSchema.extend({ name: ContactNameSchema });

export type CreateContactDto = z.infer<typeof CreateContactSchema>;
export type ContactIdDto = z.infer<typeof ContactIdSchema>;
export type UpdateContactDto = z.infer<typeof UpdateContactSchema>;
