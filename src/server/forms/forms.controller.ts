import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UnprocessableEntityException,
  UseGuards,
} from '@nestjs/common';
import { regenerateIds } from '@shared/engine';
import { type SubmissionCreate, uuid } from '@shared/model';
import {
  importFormSchema,
  type NewFormRequest,
  newFormSchema,
  stripFormOwnership,
  submissionCreateSchema,
  type SubmissionsQuery,
  submissionsQuerySchema,
  type UpdateFormRequest,
  updateFormSchema,
} from '@shared/schemas';
import type { Response } from 'express';
import { AuthGuard, OptionalAuthGuard } from '../auth/auth.guard';
import { CurrentUser, OptionalUser } from '../auth/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Repository, type User } from '../repository';
import { FormService } from './form.service';
import { type FormDefinition } from './forms.model';
import { managedForm } from './managed-form';

/** A plain `type/subtype`. The stored one is as the client sent it, maybe no valid header. */
const MIME_TYPE_RE = /^[\w.+-]+\/[\w.+-]+$/;

class ImportFormBodyPipe extends ZodValidationPipe<FormDefinition> {
  constructor() {
    super(importFormSchema);
  }

  override transform(value: unknown) {
    return super.transform(stripFormOwnership(value));
  }
}

@Controller('forms')
export class FormsController {
  constructor(
    @Inject(Repository) private readonly repository: Repository,
    @Inject(FormService) private readonly formService: FormService,
  ) {}

  @Get()
  @UseGuards(AuthGuard)
  getForms(@CurrentUser() user: User) {
    return user.role === 'admin' ? this.repository.allForms() : this.repository.forms(user.id);
  }

  /** Creates a new empty form with one page. */
  @Post()
  @HttpCode(201)
  @UseGuards(AuthGuard)
  async createForm(
    @CurrentUser() user: User,
    @Body(new ZodValidationPipe(newFormSchema)) body: NewFormRequest,
  ) {
    return this.formService.newForm(user, body.pageTitle);
  }

  /**
   * Imports a full form definition as a new draft owned by the user, whatever status it had.
   * The form, its pages and its elements get fresh ids.
   */
  @Post('import')
  @HttpCode(201)
  @UseGuards(AuthGuard)
  async importForm(
    @CurrentUser() user: User,
    @Body(new ImportFormBodyPipe()) body: FormDefinition,
  ) {
    const form = regenerateIds(body);
    form.id = uuid();
    form.status = 'draft';
    return this.repository.saveForm(user.id, form);
  }

  // Public by id: existing share links stay usable without revealing the form catalogue.
  // Those who may manage the form also get its owner, and drafts only reach them.
  @Get(':id')
  @UseGuards(OptionalAuthGuard)
  getFormById(@OptionalUser() user: User | undefined, @Param('id') id: string) {
    return this.formService.viewableForm(id, user);
  }

  /** Patches the form's own fields: its name. */
  @Patch(':id')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  async updateForm(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateFormSchema)) body: UpdateFormRequest,
  ) {
    const item = await managedForm(this.repository, id, user);
    return this.formService.updateForm(item, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @UseGuards(AuthGuard)
  async deleteForm(@CurrentUser() user: User, @Param('id') id: string) {
    const item = await managedForm(this.repository, id, user);
    await this.repository.deleteForm(item.form.id);
  }

  /** One page of the form's submissions, newest first. */
  @Get(':id/submissions')
  @UseGuards(AuthGuard)
  async getSubmissions(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(submissionsQuerySchema)) query: SubmissionsQuery,
  ) {
    const item = await managedForm(this.repository, id, user);
    return this.repository.submissions(item.form.id, query);
  }

  /** The content of an uploaded file, always as a download: respondents choose what it holds. */
  @Get(':id/submissions/:submissionId/files/:fileId')
  @UseGuards(AuthGuard)
  async getSubmissionFile(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Param('submissionId') submissionId: string,
    @Param('fileId') fileId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const item = await managedForm(this.repository, id, user);
    const file = await this.repository.submissionFile(
      { formId: item.form.id, submissionId },
      fileId,
    );
    if (!file) throw new NotFoundException({ error: 'not found' });

    // Sets a type guessed from the name too, so the stored one comes after it.
    res.attachment(file.name);
    res.setHeader(
      'Content-Type',
      MIME_TYPE_RE.test(file.mimeType) ? file.mimeType : 'application/octet-stream',
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(file.data, { length: file.data.length });
  }

  @Post(':id/submissions')
  @HttpCode(201)
  async addSubmission(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(submissionCreateSchema)) submission: SubmissionCreate,
  ) {
    if (submission.formId !== id)
      throw new UnprocessableEntityException({ error: 'submission must match the form id' });

    return await this.formService.addSubmission(submission);
  }

  @Delete(':id/submissions')
  @HttpCode(204)
  @UseGuards(AuthGuard)
  async clearSubmissions(@CurrentUser() user: User, @Param('id') id: string) {
    const item = await managedForm(this.repository, id, user);
    await this.repository.clearSubmissions(item.form.id);
  }

  @Delete(':id/submissions/:submissionId')
  @HttpCode(204)
  @UseGuards(AuthGuard)
  async deleteSubmission(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Param('submissionId') submissionId: string,
  ) {
    const item = await managedForm(this.repository, id, user);
    if (!(await this.repository.deleteSubmission(item.form.id, submissionId)))
      throw new NotFoundException({ error: 'not found' });
  }
}
