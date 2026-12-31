import tinymce from 'tinymce';
import 'tinymce/themes/silver';
import 'tinymce/models/dom';
import 'tinymce/icons/default';
import { importInlineCSS, uniqID } from '../../libs/helpers.ts';

import 'tinymce/plugins/lists/plugin.js';
import 'tinymce/plugins/link/plugin.js';
import 'tinymce/plugins/autoresize/plugin.js';

import showdown from 'showdown';

const EditorMixin = {
  name: 'editor-mixin',
  initialState: {
    tinymce: null,
  },

  created() {
    importInlineCSS(
      'tinymce-skin',
      () => import('tinymce/skins/ui/oxide/skin.css?inline'),
    );
    importInlineCSS(
      'tinymce-content',
      () => import('tinymce/skins/content/default/content.css?inline'),
    );
    importInlineCSS(
      'tinymce-ui-content',
      () => import('tinymce/skins/ui/oxide/content.css?inline'),
    );
    this.tinymce = null;
    this.listAttributes.id = uniqID();
    this.listCallbacks.attach(
      this.addCallback.bind(this),
      'EditorMixin:addCallback',
    );
  },
  addCallback(value: string, listCallbacks: Function[]) {
    //set value in editor (markdown format transform in html to edit it)

    if (this.tinymce == null) {
      const converter = new showdown.Converter();
      const htmlValue = converter.makeHtml(this.value);
      tinymce.init({
        selector: `#${this.listAttributes.id}`,
        max_height: 500,
        min_height: 120,
        resize: true,
        menubar: false,
        skin: false,
        statusbar: false,
        plugins: ['lists', 'link', 'autoresize'],
        toolbar:
          'styles | bold italic | blockquote | bullist numlist | link | removeformat',
        style_formats: [
          { title: 'Normal', format: 'p' },
          {
            title: 'Headings',
            items: [
              { title: 'Heading 1', format: 'h1' },
              { title: 'Heading 2', format: 'h2' },
              { title: 'Heading 3', format: 'h3' },
              { title: 'Heading 4', format: 'h4' },
              { title: 'Heading 5', format: 'h5' },
              { title: 'Heading 6', format: 'h6' },
            ],
          },
        ],
        //to avoid simple line break
        setup: editor => {
          editor.on('keydown', event => {
            if (event.code === 'Enter' && event.shiftKey) {
              event.preventDefault();
              event.stopPropagation();
              return false;
            }

            return true;
          });
          editor.on('init', () => {
            editor.setContent(htmlValue);
          });
        },
      });
      if (this.value) {
        const converter = new showdown.Converter();
        const htmlValue = converter.makeHtml(this.value);
        const editor = tinymce.get(this.listAttributes.id);
        if (editor != null) editor.setContent(htmlValue);
      }
    }
    const nextProcessor = listCallbacks.shift();
    if (nextProcessor) nextProcessor(value, listCallbacks);
  },
};

export { EditorMixin };
