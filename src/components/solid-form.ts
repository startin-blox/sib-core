import { Sib } from '../libs/Sib.ts';
import {
  doesResourceContainList,
  setDeepProperty,
  transformArrayToContainer,
} from '../libs/helpers.ts';
import { StoreService } from '../libs/store/storeService.ts';

import type { WidgetInterface } from '../mixins/interfaces.ts';
import { NextMixin } from '../mixins/nextMixin.ts';
import { StoreMixin } from '../mixins/storeMixin.ts';
import { ValidationMixin } from '../mixins/validationMixin.ts';
import { WidgetMixin } from '../mixins/widgetMixin.ts';

import { html, render } from 'lit';
import { ifDefined } from 'lit/directives/if-defined.js';
import { trackRenderAsync } from '../logger.ts';

const store = StoreService.getInstance();

/** Parse the value of a list item if it refers to a resource, keep it else */
function parseReference(item: unknown) {
  if (typeof item !== 'string') return item;
  try {
    const parsed = JSON.parse(item);
    if (parsed?.['@id']) return parsed;
  } catch {}
  return item;
}

/** True if the stored value of a list is a container, not the list itself */
async function isStoredContainer(
  object: Record<string, any>,
): Promise<boolean> {
  if (!object?.['@id']) return false;
  if (doesResourceContainList(object)) return true;
  if ([object['@type']].flat().includes('ldp:Container')) return true;
  return !!(await store.get(object['@id']))?.isContainer?.();
}

/** Widgets which take the items of a list as their value */
const LIST_WIDGET = /^solid-(.*-)?(multiple|multipleselect|checkboxes)(-|$)/;
/**
 * Form which creates or edits a resource.
 *
 * @demo examples/solid-form.html
 */
export const SolidForm = {
  name: 'solid-form',
  use: [WidgetMixin, StoreMixin, NextMixin, ValidationMixin],
  attributes: {
    autosave: {
      type: Boolean,
      default: null,
    },
    classSubmitButton: {
      type: String,
      default: undefined,
    },
    defaultWidget: {
      type: String,
      default: 'solid-form-label-text',
    },
    naked: {
      type: Boolean,
      default: null,
    },
    partial: {
      type: Boolean,
      default: null,
    },
    submitButton: {
      type: String,
      default: undefined,
      callback: function (newValue: string, oldValue: string) {
        if (this.noRender == null && newValue !== oldValue) this.populate();
      },
    },
    submitWidget: {
      type: String,
      default: null,
    },
  },
  initialState: {
    error: '',
  },
  get defaultMultipleWidget(): string {
    return 'solid-multiple-form';
  },
  get defaultSetWidget(): string {
    return 'solid-set-default';
  },
  async fetchData(value: string): Promise<void> {
    const load = async () => {
      await StoreMixin.fetchData.call(this, value);
      await this.rendering; // the widgets must have the values of the resource
    };
    const loading = load();
    this.loading = loading;
    try {
      await loading;
    } finally {
      if (this.loading === loading) this.loading = null;
    }
  },
  updateDOM(): Promise<void> {
    this.rendering = StoreMixin.updateDOM.call(this);
    return this.rendering;
  },
  /**
   * Wait until the form can be sent: before, its values and the request to
   * send are not known.
   * @returns false if nothing must be sent, because it was asked before the
   * stored values of an edition form were displayed
   */
  async waitForLoading(): Promise<boolean> {
    if (!this.loading) return true;
    while (this.loading) await this.loading.catch(() => {});
    return !this.resource || !!this.resource.isContainer?.();
  },
  /**
   * Items of the list stored at `path`, or null if it is a container. They are
   * not displayable if a widget cannot show them all.
   */
  async getStoredList(resource: any, path: string) {
    const parentPath = path.split('.');
    const predicate = parentPath.pop() as string;
    const parent =
      parentPath.length > 0 ? await resource[parentPath.join('.')] : resource;
    const stored: any = await parent?.getList?.(predicate);
    if (stored === undefined || stored === '') return null;

    let displayable = true;
    if (!Array.isArray(stored) && stored?.['@id']) {
      // a single reference is either a container or a list of one item
      if (await isStoredContainer(stored)) return null;
      const target = await this.store.getData(stored['@id'], this.context);
      if (target?.isContainer?.()) return null;
      displayable = !!target;
    }
    const items = [stored].flat();
    displayable &&= items.every(
      item => typeof item !== 'object' || !!item?.['@id'],
    );
    return { items, displayable };
  },
  async getValue(field: string, resource: any) {
    const name = this.getEscapedField(field);
    const widget = this.multiple(name) || this.getWidget(name);
    if (
      resource &&
      !resource.isContainer?.() &&
      LIST_WIDGET.test(widget.tagName) &&
      !this.getAction(name) &&
      !this.element.hasAttribute(`value-${field}`)
    ) {
      const list = await this.getStoredList(resource, field);
      // always a JSON array: a list of one item is compacted to this item
      if (list?.displayable && list.items.length > 0)
        return JSON.stringify(list.items);
    }
    return WidgetMixin.getValue.call(this, field, resource);
  },
  /** Check the plain lists of an edition form against the stored ones */
  async completeLists(values: Record<string, any>): Promise<void> {
    for (const widget of this.widgets) {
      const name: string = (widget.component || widget).name;
      if (name == null) continue;
      const path = name.split('.');
      const key = path.pop() as string;
      const parent = path.reduce((object, part) => object?.[part], values);
      const value = parent?.[key];
      if (!Array.isArray(value)) continue;
      const list = await this.getStoredList(this.resource, name);
      if (!list || list.items.length === 0) continue;

      if (value.length > 0) {
        // widgets give strings back: keep the type of the unchanged items
        parent[key] = value.map(
          item =>
            list.items.find(
              stored => typeof stored !== 'object' && String(stored) === item,
            ) ?? item,
        );
      } else if (
        !list.displayable ||
        widget.component?.displayedList !== JSON.stringify(list.items)
      ) {
        // the user cannot have removed items which were not displayed
        parent[key] = list.items;
      }
    }
  },
  /** Keep the translations of the stored texts which are not displayed */
  async keepTranslations(
    values: Record<string, any>,
    resource: any,
  ): Promise<void> {
    for (const [key, value] of Object.entries(values)) {
      if (key.startsWith('@')) continue;
      const items = [value].flat();
      if (!items.some(item => item && typeof item === 'object')) {
        values[key] = (await resource?.keepTranslations?.(key, value)) ?? value;
        continue;
      }
      // Nested resources with their own fields
      for (const item of items) {
        if (!item || Object.keys(item).every(name => name.startsWith('@')))
          continue;
        if (item['@id'])
          await this.keepTranslations(item, await this.store.get(item['@id']));
      }
    }
  },
  get value(): object {
    const values = {};
    for (const widget of this.widgets) {
      const name = (widget.component || widget).name;
      if (name == null) continue;
      let value = widget.component ? widget.component.getValue() : widget.value;
      if (widget.component?.multiple && Array.isArray(value)) {
        // always a list, whatever its length. Items not chosen yet are ignored
        value = value.filter(item => item !== '').map(parseReference);
      } else {
        try {
          value = JSON.parse(value);
        } catch {}
      }
      setDeepProperty(values, name.split('.'), value);
    }
    // add @id if edition
    if (this.resource && !this.resource.isContainer?.())
      values['@id'] = this.resourceId;
    return values;
  },
  get isNaked(): boolean {
    return this.element.hasAttribute('naked');
  },
  get isSavingAutomatically(): boolean {
    return this.autosave !== null;
  },
  isCreationForm(formValue: object): boolean {
    return !('@id' in formValue);
  },
  async getFormValue() {
    const value = this.value;
    if (this.resource && !this.resource.isContainer?.()) {
      for (const predicate of Object.keys(this.value)) {
        // add @id for nested resources
        const object = await this.resource.getList(predicate);

        // A list is only turned into a container if it is stored in one
        const isList = Array.isArray(value[predicate]);
        const isContainer = isList && (await isStoredContainer(object));

        // Nested containers
        if (
          (!isList || isContainer) &&
          object?.['@id'] &&
          !value[predicate]['@id']
        )
          value[predicate]['@id'] = object['@id'];
      }
      await this.completeLists(value);
      await this.keepTranslations(value, this.resource);
    }
    return transformArrayToContainer(value);
  },
  getWidget(field: string, isSet = false): WidgetInterface {
    let tagName = '';
    const widgetAttribute = this.element.getAttribute(`widget-${field}`);

    // Choose widget
    if (!widgetAttribute && this.element.hasAttribute(`upload-url-${field}`)) {
      tagName = 'solid-form-file';
    } else if (
      !widgetAttribute &&
      (this.element.hasAttribute(`range-${field}`) ||
        this.element.hasAttribute(`enum-${field}`))
    ) {
      tagName = 'solid-form-dropdown';
    } else {
      tagName =
        widgetAttribute ||
        (!isSet ? this.defaultWidget : this.defaultSetWidget);
    }
    // Create widget
    return this.widgetFromTagName(tagName);
  },
  change(resource: object): void {
    this.element.dispatchEvent(
      new CustomEvent('formChange', {
        bubbles: true,
        detail: { resource },
      }),
    );
  },
  async save() {
    if (this.loading && !(await this.waitForLoading())) return;
    this.toggleLoaderHidden(false);
    this.hideError();
    const resource = await this.getFormValue();
    resource['@context'] = this.context;
    let saved: string | null | undefined;
    try {
      if (this.partial == null) {
        saved = resource['@id']
          ? await store.put(resource, this.resourceId)
          : await store.post(resource, this.resourceId);
      } else {
        saved = await store.patch(resource, this.resourceId);
      }
    } catch (e: any) {
      this.toggleLoaderHidden(true);
      if (e?.json) {
        // if server error
        e.json().then(error => this.showError(error));
        throw e;
      }
    }
    this.element.dispatchEvent(
      new CustomEvent('save', {
        bubbles: true,
        detail: {
          resource: resource,
          id: saved || null,
        },
      }),
    );
    this.toggleLoaderHidden(true);
    return saved;
  },
  async submitForm(): Promise<void> {
    if (this.loading) {
      if (this.isWaitingToSubmit) return; // one click is enough
      this.isWaitingToSubmit = true;
      const canSubmit = await this.waitForLoading();
      this.isWaitingToSubmit = false;
      if (!canSubmit) return; // do not reset the form nor leave it
    }
    let id: string;
    const submitted = JSON.stringify(this.value);
    try {
      id = (await this.save()) || this.getFormValue()['@id'];
    } catch (_e) {
      return;
    }
    // with autosave, do not revert what the user changed during the save
    if (!this.isSavingAutomatically || submitted === JSON.stringify(this.value))
      this.reset();
    this.goToNext({ '@id': id });
  },
  async onInput(): Promise<void> {
    const formValue = await this.getFormValue();
    this.change(formValue);
  },
  async onChange(): Promise<void> {
    const formValue = await this.getFormValue();
    if (!this.isCreationForm(formValue) && this.isSavingAutomatically)
      this.submitForm(); // if autosave, submitForm
  },
  displayErrorMessage(errors: [string, any][], errorFullName = '') {
    for (const member of errors) {
      const errorNextName: string = Object.values(member)[0];
      const subErrorName =
        errorFullName === ''
          ? errorNextName
          : `${errorFullName}.${errorNextName}`;
      let errorFieldName = '';

      if (errorFullName) errorFieldName = `${errorFullName}.${errorNextName}`;
      else errorFieldName = errorNextName;

      if (errorFieldName) {
        const formField = this.element.querySelector(
          `[name="${errorFieldName}"]`,
        );
        if (formField) {
          formField.classList.add('error');
          const errorParagraph = document.createElement('p');
          if (Array.isArray(Object.values(member)[1]) === true) {
            for (const error of Object.values(member)[1]) {
              const errorText = document.createElement('p');
              errorText.textContent = error;
              errorParagraph.appendChild(errorText);
            }
          } else if (typeof Object.values(member)[1] === 'object') {
            for (const value of Object.values(Object.values(member)[1])) {
              if (Array.isArray(value)) {
                for (const error of value) {
                  const errorText = document.createElement('p');
                  errorText.textContent = error;
                  errorParagraph.appendChild(errorText);
                }
              } else if (typeof value === 'string') {
                const errorText = document.createElement('p');
                errorText.textContent = value;
                errorParagraph.appendChild(errorText);
              }
            }
          } else {
            errorParagraph.textContent = Object.values(member)[1];
          }
          errorParagraph.classList.add('error-message');
          formField.appendChild(errorParagraph);
        }
      }

      if (!Array.isArray(Object.values(member)[1]) === true) {
        const objectErrors = Object.values(member)[1];
        const subErrors = Object.entries(objectErrors);
        this.displayErrorMessage(subErrors, subErrorName);
      }
    }
  },
  empty(): void {},
  showError(e: object) {
    const errors = Object.entries(e).filter(
      field => !field[0].startsWith('@context'),
    );
    this.displayErrorMessage(errors);
    const errorTemplate = html`<p>${this.t('solid-form.validation-error')}</p>`;

    // Validation message in english ?
    const parentElement = this.element.querySelector('[data-id=error]');
    if (parentElement) render(errorTemplate, parentElement);
  },
  hideError() {
    const formErrors = this.element.querySelectorAll('.error-message');
    if (formErrors) for (const error of formErrors) error.remove();

    const errorFields = this.element.querySelectorAll('.error');
    if (errorFields)
      for (const errorField of errorFields)
        errorField.classList.remove('error');

    const parentElement = this.element.querySelector('[data-id=error]');
    if (parentElement) render('', parentElement);
  },
  reset() {
    if (!this.isNaked) this.element.querySelector('form').reset();
  },
  onSubmit(event: Event) {
    if (!this.isNaked) {
      event.preventDefault();
      this.performAction(); // In validationMixin, method defining what to do according to the present attributes
    }
  },
  validateModal() {
    //send method to validationMixin, used by the dialog modal and performAction method
    return this.submitForm();
  },
  onReset() {
    if (!this.isNaked) setTimeout(() => this.onInput());
  },
  getSubmitTemplate() {
    return html`
      <div class=${ifDefined(this.classSubmitButton)}>
        ${
          this.submitWidget === 'button'
            ? html`<button type="submit">${this.submitButton || this.t('solid-form.submit-button')}</button>`
            : html`<input type="submit" value=${this.submitButton || this.t('solid-form.submit-button')}>`
        }
      </div>
    `;
  },
  populate: trackRenderAsync(async function (): Promise<void> {
    this.element.oninput = () => this.onInput(); // prevent from firing change multiple times
    this.element.onchange = () => this.onChange();
    // this._resource = await store.get(this.resourceId);
    const fields = await this.getFields();
    const widgetTemplates = await Promise.all(
      fields.map((field: string) => this.createWidgetTemplate(field)),
    );
    const template = html`
        <div data-id="error"></div>
        ${
          !this.isNaked
            ? html`
          <form
            @submit=${this.onSubmit.bind(this)}
            @reset=${this.onReset.bind(this)}
          >
            ${widgetTemplates}
            ${!this.isSavingAutomatically ? this.getSubmitTemplate() : ''}
            ${
              this.element.hasAttribute('reset')
                ? html`<input type="reset" />`
                : ''
            }
          </form>
        `
            : html`${widgetTemplates}`
        }
        ${this.getModalDialog()}
      `;
    render(template, this.element);
  }, 'SolidForm:populate'),
};

Sib.register(SolidForm);
