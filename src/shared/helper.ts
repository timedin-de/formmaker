import {
  type ElementDefinition,
  type FormDefinition,
  type GroupElement,
  type PublicUser,
  QUESTION_TYPES,
  type QuestionDefinition,
  type QuestionType,
} from './model';

// Helper function that checks if the value exists in the object
export function has<T extends object, K extends PropertyKey>(
  object: T,
  attribute: K,
): object is Extract<T, Record<K, unknown>> {
  return attribute in object;
}

/**
 * Empty map without a prototype, for objects keyed by ids or other data, so keys like
 * `__proto__` or `constructor` are stored as plain entries.
 */
export function dict<V, K extends PropertyKey = string>(): Record<K, V> {
  return Object.create(null) as Record<K, V>;
}

export type CatchFnResult<T> = { data: T; error: null } | { data: null; error: unknown };

/** Execute a synchronous operation that may throw without losing its error. */
export function catchFn<T>(fn: () => T): CatchFnResult<T> {
  try {
    return { data: fn(), error: null };
  } catch (error) {
    return { data: null, error };
  }
}

export async function catchFnAsync<T>(fn: () => Promise<T>): Promise<CatchFnResult<T>> {
  try {
    return { data: await fn(), error: null };
  } catch (error) {
    return { data: null, error };
  }
}

export function isQuestion<T extends ElementDefinition>(
  object: T,
): object is Extract<T, QuestionDefinition> {
  return QUESTION_TYPES.includes(object.type as QuestionType);
}

export function isChoice<T extends ElementDefinition>(
  object: T,
): object is Extract<T, { type: 'choice' | 'dropdown' | 'multiChoice' }> {
  return ['choice', 'dropdown', 'multiChoice'].includes(object.type);
}

/** A readonly question: its answer always comes from its default, never from the respondent. */
export function isReadonlyQuestion(el: ElementDefinition | undefined): boolean {
  return !!el && isQuestion(el) && el.readonly;
}

export function isQuestionOrGroup<T extends ElementDefinition>(
  object: T,
): object is Extract<T, QuestionDefinition | GroupElement> {
  return QUESTION_TYPES.includes(object.type as QuestionType) || object.type === 'group';
}

/** Whether `user` may manage a form owned by `ownerId`: its owner or an admin. */
export function canManage(form: FormDefinition, user: PublicUser): boolean {
  return user.role === 'admin' || user.id === form.ownerId;
}
