import type { PostProcessorRegistry } from '../../libs/PostProcessorRegistry.ts';
import { StoreMixin } from '../../mixins/storeMixin.ts';

const MultipleFormMixin = {
  name: 'multiple-form-mixin',
  use: [StoreMixin],
  attributes: {
    widget: {
      type: String,
      default: 'solid-form-text',
    },
    addLabel: {
      type: String,
      default: '+',
      callback: function (value) {
        if (value !== this.listAttributes.addLabel)
          this.listAttributes.addLabel = value;
        this.planRender();
      },
    },
    removeLabel: {
      type: String,
      default: '×',
      callback: function (value) {
        if (value !== this.listAttributes.removeLabel)
          this.listAttributes.removeLabel = value;
        this.planRender();
      },
    },
    range: {
      type: String,
      default: '',
    },
    enum: {
      type: String,
      default: '',
    },
    addClass: {
      type: String,
      default: undefined,
      callback: function (value) {
        if (value !== this.listAttributes.addClass)
          this.listAttributes.addClass = value;
        this.planRender();
      },
    },
    removeClass: {
      type: String,
      default: undefined,
      callback: function (value) {
        if (value !== this.listAttributes.removeClass)
          this.listAttributes.removeClass = value;
        this.planRender();
      },
    },
  },
  created() {
    this.listValueTransformations.attach(
      this.setDataSrc.bind(this),
      'MultipleFormMixin:setDataSrc',
    );

    this.listAttributes.children = [];
    this.listAttributes.addLabel = this.addLabel;
    this.listAttributes.removeLabel = this.removeLabel;
    this.listAttributes.addClass = this.addClass;
    this.listAttributes.removeClass = this.removeClass;
    this.listAttributes.addItem = () => {
      this.insertWidget();
      this.planRender();
    };
    this.listAttributes.removeItem = widget => {
      this.listAttributes.children = this.listAttributes.children.filter(
        child => child !== widget,
      );
      this.render(); // the widget must be gone when `change` reads the values
      this.element.dispatchEvent(new Event('change', { bubbles: true }));
    };
  },
  setDataSrc(value: string, listValueTransformations: PostProcessorRegistry) {
    let list: any[] | undefined;
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) list = parsed;
    } catch {}
    // a plain list which was displayed can become empty
    if (!value && this.displayedList) list = [];

    if (list) {
      if (value !== this.displayedList && this.widget) {
        this.updateWidgets(list.map(item => item?.['@id'] ?? String(item)));
        this.displayedList = value;
      }
    } else if (value && value !== this.dataSrc) {
      //FIXME: Awful trick to handle both resource @ids as value and serialized arrays values
      this.dataSrc = value;
    }

    const nextProcessor = listValueTransformations.shift();
    if (nextProcessor) nextProcessor(value, listValueTransformations);
  },
  async populate() {
    // the items of a plain list come from `value`, not from a resource
    if (this.displayedList && !this.dataSrc) return this.planRender();
    const resources = await this.resource?.['listPredicate'];
    this.populatedSrc = this.dataSrc;
    this.updateWidgets(
      Array.from(resources || [], (resource: any) => resource['@id']),
    );
    this.planRender();
  },
  /**
   * Match the widgets with the values of the list: keep the widgets still in it,
   * as well as those holding a change which is not saved yet
   */
  updateWidgets(values: string[]) {
    if (!this.widget) return;
    const previous: any[] = this.listAttributes.children;
    const matches = new Map<number, any>(); // position in the list => widget
    const match = (widget: any, value?: string) => {
      const index = values.findIndex((v, i) => v === value && !matches.has(i));
      if (index === -1 || [...matches.values()].includes(widget)) return;
      matches.set(index, widget);
    };
    // Untouched widgets first, then the user's choices, then the former values
    for (const widget of previous) {
      if (widget.chosenValue === undefined)
        match(widget, widget.getAttribute('value'));
    }
    for (const widget of previous) match(widget, widget.chosenValue);
    for (const widget of previous) match(widget, widget.getAttribute('value'));

    const children = values.map((value, index) => {
      const widget = matches.get(index);
      if (!widget) return this.createItemWidget(value);
      // forget a choice which is saved, or which is not displayed anymore
      if (widget.chosenValue === value || !this.isUnsaved(widget))
        widget.chosenValue = undefined;
      if (widget.getAttribute('value') !== value)
        widget.setAttribute('value', value);
      return widget;
    });

    const kept = new Set(matches.values());
    previous.forEach((widget, index) => {
      if (!kept.has(widget) && this.isUnsaved(widget))
        children.splice(index, 0, widget);
    });
    children.forEach((widget, index) => {
      widget.itemIndex = index;
    });
    this.listAttributes.children = children;
  },
  /** True for a new empty item, or a choice still displayed and not saved */
  isUnsaved(widget: any): boolean {
    const value = widget.getAttribute('value');
    if (value === '' && !widget.chosenValue) return true;
    return (
      widget.chosenValue !== undefined &&
      widget.chosenValue !== value &&
      widget.chosenValue === this.getWidgetValue(widget)
    );
  },
  /** Current value of an item widget, as an id for resources */
  getWidgetValue(widget: any): string {
    const value = widget.component ? widget.component.getValue() : widget.value;
    try {
      return JSON.parse(value)['@id'] ?? value;
    } catch {
      return value;
    }
  },
  insertWidget(value = '') {
    if (!this.widget) return;
    const widget: any = this.createItemWidget(value);
    // indexes of the other items do not change when one is added or removed
    widget.itemIndex = Math.max(
      -1,
      ...this.listAttributes.children.map(child => child.itemIndex),
    );
    widget.itemIndex++;
    this.listAttributes.children.push(widget);
  },
  createItemWidget(value: string): HTMLElement {
    const widget = document.createElement(this.widget);
    const attributes = {
      'data-holder': true,
      name: this.name,
      value: value,
      range: this.range,
      class: this.widget,
      ...(this.enum && { enum: this.enum }),
    };
    for (const name of Object.keys(attributes)) {
      if (typeof attributes[name] === 'boolean')
        widget.toggleAttribute(name, attributes[name]);
      else widget.setAttribute(name, attributes[name]);
    }
    widget.addEventListener('change', () => {
      (widget as any).chosenValue = this.getWidgetValue(widget);
    });
    return widget;
  },
  empty() {
    // on update of the same list, `populate` only changes what differs
    if (this.dataSrc && this.dataSrc === this.populatedSrc) return;
    this.listAttributes.children = [];
    this.planRender();
  },
  getValue() {
    if (!this.dataHolder) return [];
    // Was returning an array of functions, now returns an array of values.
    // Not sure about the tests results in that context
    return Array.from(this.dataHolder).map((element: any) => {
      const elValue = this.getValueFromElement(element);
      return elValue;
    });
  },
  get type() {
    return 'resource';
  },
  get multiple() {
    return true;
  },
};

export { MultipleFormMixin };
