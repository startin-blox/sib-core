import type { PostProcessorRegistry } from '../../libs/PostProcessorRegistry.ts';
import type { Resource } from '../../libs/store/shared/types.ts';
import { StoreMixin } from '../../mixins/storeMixin.ts';

const MultipleselectFormMixin = {
  name: 'multipleselect-form-mixin',
  use: [StoreMixin],
  attributes: {
    range: {
      // range attribute is passed to the solid-dropdown
      type: String,
      default: '',
      callback: function (value: string) {
        if (value && value !== this.listAttributes.range)
          this.listAttributes.range = value;
      },
    },
    enum: {
      // enum attribute is passed to the solid-dropdown
      type: String,
      default: '',
      callback: function (value: string) {
        if (value && value !== this.listAttributes.enum)
          this.listAttributes.enum = value;
      },
    },
    orderAsc: {
      type: String,
      default: 'name',
      callback: function (newValue: string) {
        this.addToAttributes(newValue, 'orderAsc');
      },
    },
    orderDesc: {
      type: String,
      default: 'name',
      callback: function (newValue: string) {
        this.addToAttributes(newValue, 'orderDesc');
      },
    },
  },
  created() {
    this.listValueTransformations.attach(
      this.setDataSrc.bind(this),
      'MultipleselectFormMixin:setDataSrc',
    );
  },
  setDataSrc(value: string, listValueTransformations: PostProcessorRegistry) {
    if (value && value !== this.dataSrc) {
      try {
        const values = JSON.parse(value);
        if (values && Array.isArray(values)) {
          this.setValue(values);
        } else {
          this.setValue([value]);
        }
      } catch {
        this.dataSrc = value;
        this.setSingleValue(value);
      }
    }

    const nextProcessor = listValueTransformations.shift();
    if (nextProcessor) nextProcessor(value, listValueTransformations);
  },
  async populate() {
    const resources = await this.resource?.['listPredicate'];
    if (!this.resource || (!resources && !Array.isArray(this.resource))) return;
    this.setValue(resources);

    // TODO: Rationalize or clean this commented code
    // console.log("Populate of multipleselectformmixin", this.dataSrc, this.resource, this.resourceId, this.resource['ldp:contains'])
    // if (this.resource['ldp:contains']) this.setValue(this.resource['ldp:contains']);
    // else if(!Array.isArray(this.resource)) this.setValue(this.resource)

    this.planRender();
  },
  /** A container is not a value: its content is set by `populate` */
  async setSingleValue(id: string) {
    const resource = await this.store.get(id);
    if (resource?.isContainer?.()) return;
    this.setValue([{ '@id': id }]);
    this.planRender();
  },
  setValue(values: Resource[]) {
    // set the values to the dropdown
    this.listAttributes.values = JSON.stringify(values.map(r => r['@id']));
  },
  empty() {
    this.listAttributes.values = [];
    this.planRender();
  },
  get type() {
    return this.enum === '' ? 'resource' : 'string';
  },
  get multiple() {
    return true;
  },
};

export { MultipleselectFormMixin };
