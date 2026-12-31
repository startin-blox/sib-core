/**
 * Keep the stored values of a choice widget, even when their option is not
 * available: range loading, failed to load, or not containing them
 */

/** Id of a stored reference, or the stored literal itself */
function getStoredId(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  try {
    const parsed = [JSON.parse(text)].flat();
    if (parsed.length === 1 && parsed[0]?.['@id']) return parsed[0]['@id'];
  } catch {}
  return text;
}

/** Stored values still chosen: those the user did not unselect */
function getStoredIds(values: unknown, attributes: any): string[] {
  return [values]
    .flat()
    .map(getStoredId)
    .filter(id => id !== '' && !attributes.unselected?.has(id));
}

/** Options to add for the stored values which have none, to not lose them */
function getMissingOptions(ids: string[], attributes: any) {
  const available = new Set([
    ...(attributes.range || []).map(el => String(el.selectedValue)),
    ...Object.keys(attributes.enum || {}),
  ]);
  const isReference =
    !attributes.enum && (attributes.optionValue ?? '@id').includes('@id');
  return ids
    .filter(id => !available.has(id))
    .map(id => ({
      value: isReference ? `{"@id": "${id}"}` : id,
      label: id,
    }));
}

const StoredValuesMixin = {
  name: 'stored-values-mixin',
  created() {
    this.listAttributes.unselected = new Set();
  },
  /** An unselected value must not come back when its option is loaded */
  rememberUnselected() {
    for (const option of this.element.querySelectorAll(
      'option, input[type=checkbox]',
    )) {
      const id = getStoredId(option.value);
      if (option.selected || option.checked) {
        this.listAttributes.unselected.delete(id);
      } else if (option.defaultSelected || option.defaultChecked) {
        this.listAttributes.unselected.add(id); // was stored, not anymore
      }
    }
  },
};

export { StoredValuesMixin, getStoredIds, getMissingOptions };
