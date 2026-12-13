#!/usr/bin/env node
/**
 * Converts a public Google Form into a FormMaker import file (see form-schema.md).
 *
 *   npm run gform -- <form URL | saved viewform .html> [-o out.json] [--other-label Other]
 *
 * Prints the JSON to stdout unless -o is given; conversion warnings go to stderr.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { convertGoogleForm, extractGoogleFormData } from '../src/shared/import/google-form';
import { formDefinitionSchema } from '../src/shared/schemas';

const USAGE =
  'Usage: npm run gform -- <form URL | viewform .html file> [-o out.json] [--other-label Other]';

async function loadHtml(source: string): Promise<string> {
  if (!/^https?:\/\//i.test(source)) return readFile(source, 'utf8');
  // forms.gle short links and /edit links redirect or are rewritten to the public viewform page.
  const url = source.replace(/\/edit(?:[?#].*)?$/, '/viewform');
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok) throw new Error(`GET ${url} failed: ${response.status}`);
  return response.text();
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o' },
      'other-label': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help || positionals.length !== 1) {
    console.error(USAGE);
    process.exitCode = values.help ? 0 : 1;
    return;
  }

  const data = extractGoogleFormData(await loadHtml(positionals[0]));
  const { form, warnings } = convertGoogleForm(data, { otherLabel: values['other-label'] });
  // The same check the import applies, so a written file is known to import.
  const valid = formDefinitionSchema.parse(form);

  for (const warning of warnings) console.warn(`warning: ${warning}`);
  const json = `${JSON.stringify(valid, null, 2)}\n`;
  if (values.out) {
    await writeFile(values.out, json);
    const count = Object.keys(valid.elements).length;
    console.error(`Wrote ${values.out}: ${valid.pages.length} page(s), ${count} element(s)`);
  } else {
    process.stdout.write(json);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
