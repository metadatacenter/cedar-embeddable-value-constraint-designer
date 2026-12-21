import { DestroyRef, Injectable, Provider, computed, inject, signal } from '@angular/core';
import {
  InterpolationParameters,
  TranslateLoader,
  TranslateService,
  TranslationObject,
  provideTranslateLoader,
  provideTranslateService,
} from '@ngx-translate/core';
import { Observable, of } from 'rxjs';
import en from '../../assets/i18n/en.json';
import hu from '../../assets/i18n/hu.json';
import type { CetpLanguage } from '../cevcd-public-api';

export type { CetpLanguage };

/** The languages the picker speaks. A host chooses one with the element's `language` input. */
export const LANGUAGES: readonly CetpLanguage[] = ['en', 'hu'];

export const DEFAULT_LANGUAGE: CetpLanguage = 'en';

/**
 * Both maps, compiled into the bundle.
 *
 * The picker is a script a host page loads from wherever it likes, so a map fetched at runtime
 * would need a URL the picker cannot know. Bundling them costs a few kilobytes and removes the
 * question.
 */
const TRANSLATIONS: Readonly<Record<CetpLanguage, TranslationObject>> = { en, hu };

/**
 * The locale each language formats counts in.
 *
 * English is `en-US` because that is what every test browser already resolved the argument-free
 * `toLocaleString()` to, so English output is unchanged there. A viewer whose browser runs in
 * another locale now sees English counts grouped the English way rather than their own, which is
 * what a page that has chosen English should show.
 */
const NUMBER_LOCALES: Readonly<Record<CetpLanguage, string>> = { en: 'en-US', hu: 'hu-HU' };

/**
 * A language the picker speaks, or the default for any other value a host sets.
 *
 * A host often passes what the page already knows, `navigator.language` or the document's `lang`,
 * which is a tag such as `hu-HU` rather than a bare `hu`. The tag is read by its language subtag,
 * in either case and with surrounding space ignored, so `hu-HU`, `HU` and ` hu ` all mean
 * Hungarian, and `de-AT` falls back as `de` does.
 */
export function languageOf(value: unknown): CetpLanguage {
  const subtag = typeof value === 'string' ? value.trim().toLowerCase().split(/[-_]/)[0] : value;
  return LANGUAGES.find((language) => language === subtag) ?? DEFAULT_LANGUAGE;
}

/**
 * The `lang` attribute of a label the terminology server tagged with a language.
 *
 * The tag is the server's, canonicalized, so "mélanome" tagged `fr` is read in French inside an
 * English or a Hungarian picker. Null where there is no tag or it is not a well-formed BCP 47 tag,
 * and the label then takes the picker's language.
 */
const LANGUAGE_TAG_CACHE_LIMIT = 512;
const languageTagCache = new Map<string, string | null>();

export function languageTag(tag: string | undefined): string | null {
  if (typeof tag !== 'string' || !tag) return null;
  const cached = languageTagCache.get(tag);
  if (cached !== undefined) return cached;
  let resolved: string | null;
  try {
    resolved = Intl.getCanonicalLocales(tag)[0] ?? null;
  } catch {
    resolved = null;
  }
  if (languageTagCache.size >= LANGUAGE_TAG_CACHE_LIMIT) languageTagCache.clear();
  languageTagCache.set(tag, resolved);
  return resolved;
}

/** Text the picker states itself, identified by its key in the translation files. */
export interface Phrase {
  readonly key: string;
  readonly params?: InterpolationParameters;
}

/**
 * Something to tell the author: a phrase of the picker's own, or text someone else wrote.
 *
 * A plain string is text the picker did not write and so cannot translate, such as a sentence the
 * terminology server sent. Keeping the two apart is what lets a phrase follow a change of language
 * after it was raised, where a string translated at the time would stay in the old one.
 */
export type Message = Phrase | string;

export function phrase(key: string, params?: InterpolationParameters): Phrase {
  return params === undefined ? { key } : { key, params };
}

export function isPhrase(message: Message): message is Phrase {
  return typeof message !== 'string';
}

/**
 * The language the terminology server writes in.
 *
 * Its resources write every sentence they send in English, whatever the request asks for, such as a
 * refusal or the reason a tree is missing. The codes that say why a source was not searched, such
 * as `sourceUnknown`, are English words too.
 */
export const SERVER_LANGUAGE = 'en';

/**
 * The language a message is written in, where it differs from the picker's.
 *
 * Null for a phrase, which is the picker's own and speaks its language. A string is someone else's
 * text: a sentence the terminology server sent, or now and then the message of an error the browser
 * raised. Both are English, and a Hungarian picker marks them so rather than reading them as
 * Hungarian.
 */
export function messageLanguage(message: Message): string | null {
  return isPhrase(message) ? null : SERVER_LANGUAGE;
}

/** A stretch of text, and its language where that is not the picker's. */
export interface Passage {
  readonly text: string;
  readonly lang: string | null;
}

/** Text in the picker's language, or in the one named. */
export function passage(text: string, lang: string | null = null): Passage {
  return { text, lang };
}

/**
 * Carries a message out of code that reports by throwing.
 *
 * `message` holds the text when there is one to hold and the key otherwise, so a stack trace
 * still says something; what the author reads is `said`.
 */
export class MessageError extends Error {
  constructor(readonly said: Message) {
    super(isPhrase(said) ? said.key : said);
    this.name = 'MessageError';
  }
}

/**
 * The key of a counted phrase's form: one segment per count, `one` for one and `many` otherwise,
 * so a phrase counting two things chooses on both ("1 branch in 2 ontologies"). Every counted
 * phrase is chosen here. Hungarian keeps a noun singular after any number, so its forms read alike;
 * English needs them all.
 */
export function countKey(key: string, ...counts: number[]): string {
  return [key, ...counts.map((count) => (count === 1 ? 'one' : 'many'))].join('.');
}

/** What a failure tells the author: its own message when it carries one, else the fallback. */
export function messageOf(failure: unknown, fallback: Message): Message {
  if (failure instanceof MessageError) {
    return failure.said;
  }
  return failure instanceof Error ? failure.message : fallback;
}

class BundledTranslationLoader implements TranslateLoader {
  getTranslation(language: string): Observable<TranslationObject> {
    return of(TRANSLATIONS[languageOf(language)]);
  }
}

/**
 * Speaks the active language of one picker.
 *
 * Every call reads `language`, so a template or a `computed` that goes through here depends on the
 * language and is redrawn when it changes. ngx-translate's `translate` pipe does the same for the
 * static keys in the templates.
 */
@Injectable()
export class Localizer {
  private readonly translations = inject(TranslateService);
  private readonly translationRevision = signal(0);

  constructor() {
    const bump = () => this.translationRevision.update((v) => v + 1);
    const sub1 = this.translations.onTranslationChange.subscribe(bump);
    const sub2 = this.translations.onFallbackLangChange.subscribe(bump);
    inject(DestroyRef).onDestroy(() => {
      sub1.unsubscribe();
      sub2.unsubscribe();
    });
  }

  readonly language = computed(() => languageOf(this.translations.currentLang()));

  use(language: CetpLanguage): void {
    this.translations.use(language);
  }

  /**
   * A phrase in the active language. Every number it shows is written as that language writes
   * numbers, so a count reads "12,345" in English and "12 345" in Hungarian wherever it appears.
   * The other numbers a phrase takes, a position, a limit or an HTTP status, read the same way.
   */
  t(key: string, params?: InterpolationParameters): string {
    if (params === undefined) {
      const cache = this.staticCache();
      const hit = cache.get(key);
      if (hit !== undefined) return hit;
      const text: unknown = this.translations.instant(key);
      const resolved = typeof text === 'string' ? text : key;
      if (cache.size >= 1024) cache.clear();
      cache.set(key, resolved);
      return resolved;
    }
    this.language();
    this.translationRevision();
    let written: InterpolationParameters | undefined;
    for (const name in params) {
      if (!Object.hasOwn(params, name)) continue;
      const value = params[name];
      if (typeof value === 'number') {
        if (written === undefined) written = { ...params };
        written[name] = this.number(value);
      }
    }
    const text: unknown = this.translations.instant(key, written ?? params);
    return typeof text === 'string' ? text : key;
  }

  /** A phrase whose English differs between one and many; Hungarian keeps both keys alike. */
  plural(key: string, count: number | undefined, params?: InterpolationParameters): string {
    // An absent count takes the form that reads for any number, and is passed on as it came.
    return this.t(countKey(key, count ?? 0), { count, ...params });
  }

  /** A phrase counting several things, its form chosen on each count in order. */
  pluralOf(key: string, counts: readonly number[], params?: InterpolationParameters): string {
    return this.t(countKey(key, ...counts), params);
  }

  say(message: Message): string {
    return isPhrase(message) ? this.t(message.key, message.params) : message;
  }

  /** A message in the active language, marked with its own where it is someone else's text. */
  passage(message: Message): Passage {
    return passage(this.say(message), messageLanguage(message));
  }

  /** A count, grouped the way the active language groups digits. */
  number(value: number): string {
    const cache = this.numberCache();
    const key: number | string = Object.is(value, -0) ? '-0' : value;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const formatted = this.numbers().format(value);
    if (cache.size >= 2048) cache.clear();
    cache.set(key, formatted);
    return formatted;
  }

  /**
   * An exact unsigned decimal, such as the `1.0005` of a duration's seconds, written the way the
   * active language writes numbers. Every digit is kept, whereas `number` rounds to three decimal
   * places and loses precision past what a double holds.
   */
  decimal(digits: string): string {
    const [whole = '0', fraction] = digits.split('.');
    const grouped = this.numbers().format(BigInt(whole));
    return fraction ? grouped + this.decimalSeparator() + fraction : grouped;
  }

  /**
   * The active language's number format, made once a language rather than once a count: a list
   * shows a count a row, and `toLocaleString` builds a formatter for each call.
   */
  private readonly numbers = computed(() => new Intl.NumberFormat(NUMBER_LOCALES[this.language()]));
  private readonly decimalSeparator = computed(
    () =>
      this.numbers()
        .formatToParts(0.5)
        .find((part) => part.type === 'decimal')?.value ?? '.',
  );
  private readonly staticCache = computed(() => {
    this.language();
    this.translationRevision();
    return new Map<string, string>();
  });
  private readonly numberCache = computed(() => {
    this.language();
    return new Map<number | string, string>();
  });
}

/**
 * The providers that give one picker its own language.
 *
 * Declared as view providers of the picker, so each element on a page holds its own translation
 * service and two pickers can speak different languages side by side. View providers are also
 * what the picker's own template, its pipes and its child components resolve.
 */
export function provideLocalization(): Provider[] {
  return [
    ...provideTranslateService({
      loader: provideTranslateLoader(() => new BundledTranslationLoader()),
      lang: DEFAULT_LANGUAGE,
      fallbackLang: DEFAULT_LANGUAGE,
    }),
    Localizer,
  ];
}
