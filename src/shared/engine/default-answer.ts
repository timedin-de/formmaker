import {
  intervalSeconds,
  type FieldValue,
  type QuestionDefinition,
  type TimeInterval,
} from '@shared/model';
import { answerSchemaFor, anyIsoTime, localIsoDateTime, zonedIsoDateTime } from '@shared/schemas';
import { numericValue, stepSeconds } from './validators';

/**
 * A default (static, expression or "from field") as the question takes it as an answer, or
 * null when it does not fit. Respondents never see an error for a value they did not enter, so
 * a default is converted where the intent is clear and dropped otherwise: dates and times are
 * taken from any ISO value in local time and rounded down to the question's interval, and
 * numeric text becomes a number.
 */
export function defaultAnswer(el: QuestionDefinition, value: FieldValue): FieldValue {
  if (value === null) return null;
  const answer = convert(el, value);
  return answerSchemaFor(el).safeParse(answer).success ? answer : null;
}

function convert(el: QuestionDefinition, value: FieldValue): FieldValue {
  if (typeof value !== 'string') return value;
  switch (el.type) {
    case 'number':
    case 'scale':
      return numericValue(value) ?? value;
    case 'date':
      return localDateTime(value)?.slice(0, 10) ?? value;
    case 'time': {
      const time = anyIsoTime.safeParse(value).success ? value : localDateTime(value)?.slice(11);
      return time ? floorTime(time, el.timeInterval) : value;
    }
    case 'dateTime': {
      const dateTime = localDateTime(value);
      return dateTime ? floorTime(dateTime, el.timeInterval) : value;
    }
    default:
      return value;
  }
}

/**
 * `yyyy-MM-ddTHH:mm[:ss]` of a complete ISO date-time, a zoned one converted to local time.
 * Anything else, such as trailing text, gives undefined so the default stays empty.
 */
function localDateTime(value: string): string | undefined {
  // Zoned first: the local schema accepts a trailing `Z` as well.
  if (zonedIsoDateTime.safeParse(value).success) {
    const time = Date.parse(value);
    if (Number.isNaN(time)) return undefined;
    const offset = new Date(time).getTimezoneOffset() * 60_000;
    return new Date(time - offset).toISOString().slice(0, 19);
  }
  // Up to the seconds: a fraction is dropped.
  return localIsoDateTime.safeParse(value).success ? value.slice(0, 19) : undefined;
}

/**
 * `HH:mm[:ss]` or `yyyy-MM-ddTHH:mm[:ss]` rounded down to the interval, counted from the
 * picker's step base like the validator does (`stepSeconds`); seconds only when not zero.
 */
function floorTime(value: string, interval: TimeInterval): string {
  const total = stepSeconds(value);
  if (total === null) return value;
  const step = intervalSeconds(interval);
  const iso = new Date(Math.floor(total / step) * step * 1000).toISOString();
  const floored = value.includes('T') ? iso.slice(0, 19) : iso.slice(11, 19);
  return floored.endsWith(':00') ? floored.slice(0, -3) : floored;
}
