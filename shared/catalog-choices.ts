import { z } from 'zod';

export type CatalogOption = string | number;

const maxChoices = 200;
const maxChoiceLength = 200;
const lengthError = 'Use whole millimetres from 0 to 10,000.';
const choiceText = z.string().trim().min(1, 'Enter a value.').max(maxChoiceLength, `Use at most ${maxChoiceLength} characters per value.`)
  .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u, 'Enter a single line without control characters.');
const choiceLength = z.number().int(lengthError).min(0, lengthError).max(10000, lengthError);

function uniqueChoices<T extends z.ZodType<CatalogOption>>(value: T) {
  return z.array(value).max(maxChoices, `Use at most ${maxChoices} values.`).superRefine((values, context) => {
    const seen = new Set<string>();
    for (const [index, item] of values.entries()) {
      const key = String(item).toLowerCase();
      if (seen.has(key)) context.addIssue({ code: 'custom', path: [index], message: `Duplicate value “${item}”.` });
      seen.add(key);
    }
  });
}

const textChoices = uniqueChoices(choiceText);
const numberChoices = uniqueChoices(choiceLength);

export const catalogChoiceLists = {
  socket: { title: 'CPU sockets', values: textChoices, defaults: ['AM5', 'AM4', 'LGA1851', 'LGA1700', 'LGA1200', 'LGA1151', 'sTR5', 'sTRX4', 'TR4', 'SP5', 'SP3'] },
  formFactor: { title: 'Motherboard form factors', values: textChoices, defaults: ['ATX', 'Micro-ATX', 'Mini-ITX', 'E-ATX'] },
  memoryType: { title: 'Memory types', values: textChoices, defaults: ['DDR5', 'DDR4', 'DDR3', 'DDR2', 'DDR', 'LPDDR5', 'LPDDR4'] },
  supportedOS: { title: 'Supported operating systems', values: textChoices, defaults: ['Windows 11', 'Windows 10', 'Windows Server 2025', 'Ubuntu', 'Debian', 'Red Hat Enterprise Linux', 'Linux', 'macOS'] },
  m2Lengths: { title: 'M.2 lengths (mm)', values: numberChoices, defaults: [30, 42, 60, 80, 110] },
  bifurcationModes: { title: 'PCIe bifurcation modes', values: textChoices, defaults: ['x16', 'x8', 'x4', 'x2', 'x1', 'x8/x8', 'x8/x4/x4', 'x4/x8/x4', 'x4/x4/x8', 'x4/x4/x4/x4', 'x4/x4', 'x4/x2/x2', 'x2/x2/x2/x2', 'x2/x2', 'x1/x1/x1/x1', 'x1/x1'] },
};

export type CatalogChoiceKey = keyof typeof catalogChoiceLists;
export const catalogChoiceKeys = Object.keys(catalogChoiceLists) as CatalogChoiceKey[];
export const catalogChoiceKeySchema = z.enum(catalogChoiceKeys);
type ChoiceShape = { [K in CatalogChoiceKey]: z.ZodOptional<typeof catalogChoiceLists[K]['values']> };
const choiceShape = Object.fromEntries(catalogChoiceKeys.map(key => [key, catalogChoiceLists[key].values.optional()])) as ChoiceShape;
const catalogChoicesSchema = z.strictObject(choiceShape);
export type CatalogChoices = z.infer<typeof catalogChoicesSchema>;
export interface CatalogChoicesSnapshot { choices: CatalogChoices; revision: string }

export function isCatalogChoiceKey(value: unknown): value is CatalogChoiceKey {
  return typeof value === 'string' && Object.hasOwn(catalogChoiceLists, value);
}

export function parseCatalogChoices(input: unknown): CatalogChoices {
  const result = catalogChoicesSchema.safeParse(input);
  if (result.success) return result.data;
  const issue = result.error.issues[0]!;
  const key = issue.path[0];
  throw Error(isCatalogChoiceKey(key) ? `${catalogChoiceLists[key].title}: ${issue.message}` : issue.message);
}

export function parseMillimetres(value: unknown): number | undefined {
  if (value == null || typeof value === 'string' && !value.trim()) return undefined;
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+(?:\.0+)?$/.test(value.trim()))) throw TypeError(lengthError);
  const result = choiceLength.safeParse(Number(value));
  if (!result.success) throw RangeError(lengthError);
  return result.data;
}

export function parseCatalogChoiceLines(key: CatalogChoiceKey, input: string): CatalogOption[] {
  const lines = input.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const values = key === 'm2Lengths' ? lines.map(parseMillimetres) : lines;
  return parseCatalogChoices({ [key]: values })[key] ?? [];
}
