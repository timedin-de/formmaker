import { ConflictException } from '@nestjs/common';
import { type DataSource, In } from 'typeorm';

import {
  toPortableForm,
  type FormDefinition,
  type FormWithOwner,
} from '../shared/model/form.model.js';
import type { Submission, SubmissionsPage } from '../shared/model/submission.model.js';
import type { UserRole } from '../shared/model/user.model.js';
import { publicUser } from './auth/auth-helper.js';
import {
  formatSubmissionCursor,
  formDefinitionSchema,
  stripFormOwnership,
  type SubmissionsQuery,
} from '../shared/schemas/index.js';
import { FormEntity, SubmissionEntity, type FormEntityModel } from './entities/form.js';
import { SessionEntity, UserEntity, type UserEntityModel } from './entities/user.js';
import {
  DatabaseFileStore,
  type FileStore,
  type SubmissionFile,
  type SubmissionRef,
} from './forms/file-store.js';

export interface User {
  id: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  createdAt: string;
}

export class Repository {
  constructor(
    private readonly source: DataSource,
    private readonly files: FileStore = new DatabaseFileStore(source),
  ) {}

  async users(): Promise<User[]> {
    return this.source.getRepository(UserEntity).find({ order: { email: 'ASC' } });
  }

  async userCount(): Promise<number> {
    return this.source.getRepository(UserEntity).count();
  }

  async userByEmail(email: string): Promise<User | null> {
    return this.source.getRepository(UserEntity).findOneBy({ email });
  }

  async userById(id: string): Promise<User | null> {
    return this.source.getRepository(UserEntity).findOneBy({ id });
  }

  /** The user of an unexpired session, in one query. */
  async userBySession(tokenHash: string): Promise<User | null> {
    return this.source
      .getRepository(UserEntity)
      .createQueryBuilder('user')
      .innerJoin(SessionEntity.options.name, 'session', 'session.userId = user.id')
      .where('session.tokenHash = :tokenHash', { tokenHash })
      .andWhere('session.expiresAt > :now', { now: new Date().toISOString() })
      .getOne();
  }

  async createUser(user: User): Promise<void> {
    await this.source.getRepository(UserEntity).insert(user);
  }

  async updateUserPassword(id: string, passwordHash: string): Promise<boolean> {
    return (
      (await this.source.getRepository(UserEntity).update(id, { passwordHash })).affected === 1
    );
  }

  async updateUserEmail(id: string, email: string): Promise<boolean> {
    return (await this.source.getRepository(UserEntity).update(id, { email })).affected === 1;
  }

  async patchUser(id: string, patch: Partial<Omit<UserEntityModel, 'createdAt' | 'id'>>) {
    return (await this.source.getRepository(UserEntity).update(id, patch)).affected === 1;
  }

  /** Remove a user together with their forms, submissions and sessions. */
  async deleteUserWithData(id: string): Promise<void> {
    await this.source.transaction(async (em) => {
      const forms = await em.getRepository(FormEntity).find({
        select: { id: true },
        where: { ownerId: id },
      });
      if (forms.length > 0) {
        const formIds = forms.map((f) => f.id);
        await this.files.remove(em, { formIds });
        await em.getRepository(SubmissionEntity).delete({ formId: In(formIds) });
      }
      await em.getRepository(FormEntity).delete({ ownerId: id });
      await em.getRepository(SessionEntity).delete({ userId: id });
      await em.getRepository(UserEntity).delete({ id });
    });
  }

  async createSession(tokenHash: string, userId: string, expiresAt: string): Promise<void> {
    await this.source.getRepository(SessionEntity).insert({
      tokenHash,
      userId,
      expiresAt,
      createdAt: new Date().toISOString(),
    });
  }

  async deleteSession(tokenHash: string): Promise<void> {
    await this.source.getRepository(SessionEntity).delete(tokenHash);
  }

  async pruneSessions(): Promise<void> {
    await this.source
      .getRepository(SessionEntity)
      .createQueryBuilder()
      .delete()
      .where('expires_at <= :now', { now: new Date().toISOString() })
      .execute();
  }

  async clearUsersSessions(userid: string, exceptTokenHash?: string) {
    const query = this.source
      .getRepository(SessionEntity)
      .createQueryBuilder()
      .delete()
      .where('user_id = :userid', { userid });

    if (exceptTokenHash !== undefined) {
      query.andWhere('token_hash != :tokenHash', { tokenHash: exceptTokenHash });
    }

    await query.execute();
  }

  async forms(ownerId: string): Promise<FormWithOwner[]> {
    const rows = await this.source.getRepository(FormEntity).find({
      where: { ownerId },
      order: { updatedAt: 'DESC' },
      relations: { owner: true },
    });

    return rows.map(toFormWithOwner);
  }

  async allForms(): Promise<FormWithOwner[]> {
    const rows = await this.source.getRepository(FormEntity).find({
      order: { updatedAt: 'DESC' },
      relations: { owner: true },
    });
    return rows.map(toFormWithOwner);
  }

  async formCount(): Promise<number> {
    return this.source.getRepository(FormEntity).count();
  }

  /**
   * The stored form with its owner and `revision`, the row's `updated_at`; pass the
   * revision back to `saveForm` to reject the write if the form changed meanwhile.
   */
  async form(
    id: string,
  ): Promise<{ form: FormDefinition; ownerId: string; revision: string } | null> {
    const row = await this.source.getRepository(FormEntity).findOneBy({ id });
    if (!row?.document) return null;
    return { form: parseDocument(row.document), ownerId: row.ownerId, revision: row.updatedAt };
  }

  async ownedForm(id: string): Promise<FormWithOwner | null> {
    const row = await this.source.getRepository(FormEntity).findOne({
      where: { id },
      relations: { owner: true },
    });
    if (!row?.document) return null;
    return toFormWithOwner(row);
  }

  /**
   * Inserts or replaces a form. With `revision` (from `form()`) the write is a single
   * conditional UPDATE that only applies while the row still has that revision, and
   * throws 409 otherwise, so concurrent read-modify-write requests can't overwrite
   * each other.
   */
  async saveForm(ownerId: string, form: FormDefinition, revision?: string): Promise<FormWithOwner> {
    const existing = await this.form(form.id);
    let now = new Date().toISOString();
    // A new revision must differ from the one it replaces, even within the same millisecond.
    if (revision !== undefined && now <= revision)
      now = new Date(Date.parse(revision) + 1).toISOString();
    const saved: FormDefinition = {
      ...existing?.form,
      ...toPortableForm(form),
      ownerId,
      createdAt: existing?.form.createdAt || form.createdAt || now,
      updatedAt: now,
    };
    const forms = this.source.getRepository(FormEntity);
    const row = { ownerId, document: JSON.stringify(saved), updatedAt: now };
    if (revision === undefined) {
      await forms.save({ id: form.id, createdAt: saved.createdAt ?? now, ...row });
    } else {
      const { affected } = await forms.update({ id: form.id, updatedAt: revision }, row);
      if (affected !== 1)
        throw new ConflictException({
          error: `form ${form.id} was changed by another request, reload it`,
        });
    }
    const owned = await this.ownedForm(form.id);
    if (!owned) throw new Error('form was not saved');
    return owned;
  }

  async deleteForm(id: string): Promise<boolean> {
    return this.source.transaction(async (em) => {
      await this.files.remove(em, { formIds: [id] });
      return (await em.getRepository(FormEntity).delete(id)).affected === 1;
    });
  }

  /**
   * Up to `limit` submissions of a form, newest first, starting after `cursor`. The documents
   * were validated when they were stored, so they are not validated again.
   */
  async submissions(formId: string, { limit, cursor }: SubmissionsQuery): Promise<SubmissionsPage> {
    const submissions = this.source.getRepository(SubmissionEntity);
    const query = submissions
      .createQueryBuilder('submission')
      .where('submission.formId = :formId', { formId })
      .orderBy('submission.submittedAt', 'DESC')
      .addOrderBy('submission.id', 'DESC')
      // One more than asked for tells whether another page follows.
      .limit(limit + 1);
    if (cursor) {
      // The first condition alone bounds the index range; the second skips what was listed.
      query
        .andWhere('submission.submittedAt <= :submittedAt', cursor)
        .andWhere('(submission.submittedAt < :submittedAt OR submission.id < :id)', cursor);
    }
    const [rows, total] = await Promise.all([query.getMany(), submissions.countBy({ formId })]);

    const listed = rows.slice(0, limit);
    return {
      items: listed.map((row) => JSON.parse(row.document) as Submission),
      next: rows.length > limit ? formatSubmissionCursor(listed[limit - 1]) : undefined,
      total,
    };
  }

  /** Stores a submission together with the content of its `files`. */
  async addSubmission(submission: Submission, files: SubmissionFile[] = []): Promise<void> {
    const { id, formId, submittedAt } = submission;
    await this.source.transaction(async (em) => {
      await em
        .getRepository(SubmissionEntity)
        .insert({ id, formId, document: JSON.stringify(submission), submittedAt });
      await this.files.save(em, { formId, submissionId: id }, files);
    });
  }

  submissionFile(submission: SubmissionRef, fileId: string): Promise<SubmissionFile | null> {
    return this.files.load(submission, fileId);
  }

  async clearSubmissions(formId: string): Promise<void> {
    await this.source.transaction(async (em) => {
      await this.files.remove(em, { formIds: [formId] });
      await em.getRepository(SubmissionEntity).delete({ formId });
    });
  }

  async deleteSubmission(formId: string, submissionId: string): Promise<boolean> {
    return this.source.transaction(async (em) => {
      await this.files.remove(em, { formId, submissionId });
      return (
        (await em.getRepository(SubmissionEntity).delete({ id: submissionId, formId })).affected ===
        1
      );
    });
  }
}

/** A stored form document, validated and without ownership fields. */
function parseDocument(document: string): FormDefinition {
  return toPortableForm(formDefinitionSchema.parse(stripFormOwnership(JSON.parse(document))));
}

function toFormWithOwner(row: FormEntityModel): FormWithOwner {
  return {
    ...parseDocument(row.document),
    ownerId: row.ownerId,
    owner: row.owner ? publicUser(row.owner) : null,
  };
}
