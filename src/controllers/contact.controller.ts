import { Router } from 'express';
import { UserRole } from '@appTypes';
import {
  ContactIdSchema,
  CreateContactSchema,
  UpdateContactSchema,
  type ContactIdDto,
  type CreateContactDto,
  type UpdateContactDto,
} from '@dtos/contact.dto';
import { authenticate, authorize, validateDTO } from '@middlewares';
import { contactService } from '@services/contact.service';

export const contactRouter = Router();

contactRouter.use(authenticate, authorize(UserRole.USER));

contactRouter.get('/', async (_req, res) => {
  res.json({ result: await contactService.list(res.locals.userId!) });
});

contactRouter.post('/', validateDTO(CreateContactSchema), async (_req, res) => {
  const dto = res.locals.validatedDto as CreateContactDto;
  const { contact, created } = await contactService.create(res.locals.userId!, dto);
  res.status(created ? 201 : 200).json({ result: contact });
});

contactRouter.get('/:contactId', validateDTO(ContactIdSchema), async (_req, res) => {
  const { contactId } = res.locals.validatedDto as ContactIdDto;
  res.json({ result: await contactService.get(res.locals.userId!, contactId) });
});

contactRouter.patch('/:contactId', validateDTO(UpdateContactSchema), async (_req, res) => {
  const { contactId, name } = res.locals.validatedDto as UpdateContactDto;
  res.json({ result: await contactService.update(res.locals.userId!, contactId, name) });
});

contactRouter.delete('/:contactId', validateDTO(ContactIdSchema), async (_req, res) => {
  const { contactId } = res.locals.validatedDto as ContactIdDto;
  await contactService.delete(res.locals.userId!, contactId);
  res.sendStatus(204);
});
