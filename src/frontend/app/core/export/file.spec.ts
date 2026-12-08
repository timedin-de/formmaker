import { formDefinitionSchema } from '@shared/schemas';
import { newForm } from '@test/helper';
import { downloadFormJson } from './file';

describe('downloadFormJson', () => {
  afterEach(() => vi.restoreAllMocks());

  it('leaves the status and ownership out of the exported JSON', async () => {
    let blob: Blob | undefined;
    URL.createObjectURL = vi.fn((b: Blob) => {
      blob = b;
      return 'blob:form';
    });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    const form = { ...newForm('Exported'), status: 'published' as const, ownerId: 'owner-1' };
    downloadFormJson(form, 'Exported');

    const exported = JSON.parse((await blob?.text()) ?? '{}') as Record<string, unknown>;
    expect(exported['name']).toBe('Exported');
    expect(exported).not.toHaveProperty('status');
    expect(exported).not.toHaveProperty('ownerId');
    // The import endpoint validates with this schema, so the export imports, as a draft.
    expect(formDefinitionSchema.parse(exported).status).toBe('draft');
  });
});
