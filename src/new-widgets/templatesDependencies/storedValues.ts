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
