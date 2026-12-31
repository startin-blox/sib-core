/**
 * A widget cannot select a stored value which has no option: the range is
 * loading, has failed to load, or does not contain it. These helpers give such
 * a value back to the form, without changing what is displayed.
 */
import { isUrlOrRelativePath } from '../../libs/helpers.ts';

/** Id of a reference to a resource (possibly in a list of one), else itself */
export function valueKey(value: any): string {
  let parsed = value;
  try {
    parsed = JSON.parse(value);
  } catch {}
  if (Array.isArray(parsed) && parsed.length === 1) parsed = parsed[0];
  return parsed?.['@id'] ?? String(value);
}

/** Stored value written as the value of an option would be */
export function toOptionValue(widget: any, stored: any): string {
  const key = valueKey(stored);
  const isResource =
    !widget.enum &&
    (widget.optionValue?.includes('@id') || isUrlOrRelativePath(key));
  return isResource ? `{"@id": "${key}"}` : key;
}

/**
 * Selected values of a multiple field, plus the stored ones which have no
 * option: the user cannot have removed those
 */
export function withStoredValues(
  widget: any,
  options: string[],
  selected: string[],
): any[] {
  const available = new Set(options.filter(o => o !== '').map(valueKey));
  const chosen = new Set(selected.map(valueKey));
  const stored: string[] = [widget.listAttributes.values]
    .flat()
    .filter(value => value != null && value !== '')
    .map(value => toOptionValue(widget, value));
  const isMissing = (value: string) => !available.has(valueKey(value));
  let values = selected;
  if (stored.some(isMissing)) {
    // stored order first, then the values added by the user
    const storedKeys = new Set(stored.map(valueKey));
    values = [
      ...stored.filter(v => isMissing(v) || chosen.has(valueKey(v))),
      ...selected.filter(v => !storedKeys.has(valueKey(v))),
    ];
  }
  return values.map(value => {
    if (!value) return null;
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  });
}
