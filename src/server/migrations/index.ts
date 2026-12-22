import type { MigrationInterface } from 'typeorm';
import { Baseline1790962678136 } from './1790962678136-Baseline.js';
import { MoveElementLimitsToValidations1791557333065 } from './1791557333065-MoveElementLimitsToValidations.js';
import { NormalizeFormElements1792108800000 } from './1792108800000-NormalizeFormElements.js';
import { RemoveChoiceOptionValues1793018699343 } from './1793018699343-RemoveChoiceOptionValues.js';
import { RemoveUnusedFormFields1796432943004 } from './1796432943004-RemoveUnusedFormFields.js';
import { RemoveUnusedElementFields1796432943005 } from './1796432943005-RemoveUnusedElementFields.js';
import { MergeRequiredRule1796432943006 } from './1796432943006-MergeRequiredRule.js';
import { DropBuiltInRuleMessages1796432943007 } from './1796432943007-DropBuiltInRuleMessages.js';
import { RemoveMultipleFiles1796432943008 } from './1796432943008-RemoveMultipleFiles.js';
import { CompactElementIds1796432943009 } from './1796432943009-CompactElementIds.js';
import { ClearReadonlyRules1796432943010 } from './1796432943010-ClearReadonlyRules.js';
import { StoreSubmissionFiles1796432943011 } from './1796432943011-StoreSubmissionFiles.js';

/**
 * Listed explicitly (no glob): the server is bundled with ncc, which cannot
 * resolve migration files from disk at runtime. Append new migrations here.
 */
export const migrations: (new () => MigrationInterface)[] = [
  Baseline1790962678136,
  MoveElementLimitsToValidations1791557333065,
  NormalizeFormElements1792108800000,
  RemoveChoiceOptionValues1793018699343,
  RemoveUnusedFormFields1796432943004,
  RemoveUnusedElementFields1796432943005,
  MergeRequiredRule1796432943006,
  DropBuiltInRuleMessages1796432943007,
  RemoveMultipleFiles1796432943008,
  CompactElementIds1796432943009,
  ClearReadonlyRules1796432943010,
  StoreSubmissionFiles1796432943011,
];
