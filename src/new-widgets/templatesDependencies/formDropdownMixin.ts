import { toOptionValue, valueKey, withStoredValues } from './storedValues.ts';

const FormDropdownMixin = {
  name: 'form-dropdown-mixin',
  attributes: {
    values: {
      // used to set more than 1 value, for multiple select
      type: String,
      default: '',
      callback: function (value) {
        if (value) {
          try {
            this.listAttributes.values = JSON.parse(value);
          } catch (e) {
            console.error(e);
            this.listAttributes.values = [];
          }
          this.render(); // use render to make sure the dispatch always happen after
          this.dispatchChange();
        }
      },
    },
    dataId: {
      type: String,
      default: '',
      callback: function (newValue: string) {
        this.addToAttributes(newValue, 'id');
      },
    },
  },
  created() {
    this.listAttributes.values = [];
    if (
      this.listAttributes.value &&
      !JSON.parse(this.listAttributes.value['@id']) &&
      Array.isArray(JSON.parse(this.listAttributes.value))
    ) {
      this.listAttributes.values = this.listAttributes.value;
    }
    if (this.multiple) this.listAttributes.multiple = true;
  },
  attached() {
    // `input` comes from the user, or from the autocompletion on his behalf
    this.element.addEventListener('input', (e: Event) => {
      const target = e.target as Element;
      if (target === this.element || target.tagName === 'SELECT')
        this.editedValue = this.value;
    });
    // a reset of the form cancels what the user did
    this.element.closest('form')?.addEventListener('reset', () => {
      this.editedValue = undefined;
    });
  },
  dispatchChange() {
    if (!this.element.querySelector('select')) return;
    this.element.querySelector('select').dispatchEvent(new Event('change'));
  },
  getValue() {
    if (!this.multiple) {
      // simple select
      if (this.dataHolder?.length > 1)
        this.showDataHolderError(1, this.dataHolder.length);
      const selected = this.dataHolder
        ? this.getValueFromElement(this.dataHolder[0])
        : '';
      return this.isStoredValueKept()
        ? toOptionValue(this, this.value)
        : selected;
    }
    // multiple select
    const options = Array.from(
      this.element.querySelectorAll('option'),
    ) as HTMLOptionElement[];
    return withStoredValues(
      this,
      options.map(el => el.value),
      options.filter(el => el.selected).map(el => el.value),
    );
  },
  /** True if the stored value has no option and the user did not replace it */
  isStoredValueKept(): boolean {
    if (!this.value || this.editedValue === this.value) return false;
    const key = valueKey(this.value);
    if (key.startsWith('[')) return false; // not a single value
    const options = Array.from(
      this.element.querySelectorAll('option'),
    ) as HTMLOptionElement[];
    return !options.some(el => el.value && valueKey(el.value) === key);
  },
  get type() {
    return this.enum === '' ? 'resource' : 'string';
  },
  get multiple() {
    return this.element.hasAttribute('multiple');
  },
};

export { FormDropdownMixin };
