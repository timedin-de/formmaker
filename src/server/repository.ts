import { ConflictException } from '@nestjs/common';
import { In, type DataSource } from 'typeorm';

import { withEncryptionKey, type UserEncryptionKey } from '../shared/model/encryption.model.js';
import {
  toPortableForm,
  type FormDefinition,
  type FormWithOwner,
} from '../shared/model/form.model.js';
import type { Submission } from '../shared/model/submission.model.js';
import type { UserRole } from '../shared/model/user.model.js';
import {
  encryptionPublicKeySchema,
  formDefinitionSchema,
  stripFormOwnership,
  submissionSchema,
  wrappedPrivateKeySchema,
} from '../shared/schemas/index.js';
import { publicUser } from './auth/auth-helper.js';
import { EncryptionKeyEntity } from './entities/encryption-key.js';
import { FormEntity, SubmissionEntity, type FormEntityModel } from './entities/form.js';
import { SessionEntity, UserEntity, type UserEntityModel } from './entities/user.js';

export interface User {
  id: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  createdAt: string;
}

export class Repository {
  constructor(private readonly source: DataSource) {}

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
        await em.getRepository(SubmissionEntity).delete({ formId: In(forms.map((f) => f.id)) });
      }
      await em.getRepository(EncryptionKeyEntity).delete({ userId: id });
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

  /** The user's submission encryption key, or null if they have none. */
  async encryptionKey(userId: string): Promise<UserEncryptionKey | null> {
    const row = await this.source.getRepository(EncryptionKeyEntity).findOneBy({ userId });
    if (!row) return null;
    return {
      keyId: row.keyId,
      publicKey: encryptionPublicKeySchema.parse(JSON.parse(row.publicKey)),
      wrappedPrivateKey: wrappedPrivateKeySchema.parse(JSON.parse(row.wrappedPrivateKey)),
    };
  }

  /**
   * Stores the user's key and stamps its public key into every form of theirs
   * that encrypts submissions.
   */
  async saveEncryptionKey(userId: string, key: UserEncryptionKey): Promise<void> {
    const now = new Date().toISOString();
    const existing = await this.source.getRepository(EncryptionKeyEntity).findOneBy({ userId });
    await this.source.getRepository(EncryptionKeyEntity).save({
      userId,
      keyId: key.keyId,
      publicKey: JSON.stringify(key.publicKey),
      wrappedPrivateKey: JSON.stringify(key.wrappedPrivateKey),
      createdAt: existing?.keyId === key.keyId ? existing.createdAt : now,
      updatedAt: now,
    });
    if (existing?.keyId === key.keyId) return;
    for (const form of await this.forms(userId)) {
      if (form.settings.encryption) await this.saveForm(userId, form);
    }
  }

  /**
   * Inserts or replaces a form. With `revision` (from `form()`) the write is a single
   * conditional UPDATE that only applies while the row still has that revision, and throws 409 otherwise, so concurrent read-modify-write requests can't overwrite each other. A form that encrypts submissions always gets the owner's current public key, whatever key the client sent along.
   */
  async saveForm(ownerId: string, form: FormDefinition, revision?: string): Promise<FormWithOwner> {
    const existing = await this.form(form.id);
    let now = new Date().toISOString();
    // A new revision must differ from the one it replaces, even within the same millisecond.
    if (revision !== undefined && now <= revision)
      now = new Date(Date.parse(revision) + 1).toISOString();
    const key = form.settings.encryption ? await this.encryptionKey(ownerId) : null;
    const saved: FormDefinition = {
      ...existing?.form,
      ...toPortableForm(withEncryptionKey(form, key)),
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
    return (await this.source.getRepository(FormEntity).delete(id)).affected === 1;
  }

  async submissions(formId: string): Promise<Submission[]> {
    const rows = await this.source.getRepository(SubmissionEntity).find({
      where: { formId },
      order: { submittedAt: 'DESC' },
    });

    return rows.map((row) => submissionSchema.parse(JSON.parse(row.document)));
  }

  async addSubmission(submission: Submission): Promise<void> {
    await this.source.getRepository(SubmissionEntity).insert({
      id: submission.id,
      formId: submission.formId,
      document: JSON.stringify(submission),
      submittedAt: submission.submittedAt,
    });
  }

  async clearSubmissions(formId: string): Promise<void> {
    await this.source.getRepository(SubmissionEntity).delete({ formId });
  }

  async deleteSubmission(formId: string, submissionId: string): Promise<boolean> {
    return (
      (await this.source.getRepository(SubmissionEntity).delete({ id: submissionId, formId }))
        .affected === 1
    );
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
