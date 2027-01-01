import { Sib } from '../libs/Sib.ts';
import { NextMixin } from '../mixins/nextMixin.ts';
import { ValidationMixin } from '../mixins/validationMixin.ts';

import { html, render } from 'lit';
import { ifDefined } from 'lit/directives/if-defined.js';
import { normalizeContext } from '../libs/helpers.ts';
import { AuthFetchResolver } from '../libs/store/auth/AuthFetchResolver.ts';
import { base_context } from '../libs/store/impl/ldp/LdpStore.ts';
import { trackRenderAsync } from '../logger.ts';
import { ContextMixin } from '../mixins/contextMixin.ts';

import { StoreService } from '../libs/store/storeService.ts';

/**
 * Button with which the user joins or leaves a group.
 *
 * @demo examples/solid-membership.html
 */
export const SolidMembership = {
  name: 'solid-membership',
  use: [NextMixin, ValidationMixin, ContextMixin],
  attributes: {
    store: {
      type: String,
      default: null,
    },
    dataSrc: {
      type: String,
      default: null,
      callback: function () {
        this.resourceId = this.dataSrc;
        this.planRender();
      },
    },
    dataTargetSrc: {
      type: String,
      default: null,
    },
    dataLeaveLabel: {
      type: String,
      default: null,
      callback: function (newValue: string, oldValue: string) {
        if (newValue !== oldValue) this.planRender();
      },
    },
    dataJoinLabel: {
      type: String,
      default: null,
      callback: function (newValue: string, oldValue: string) {
        if (newValue !== oldValue) this.planRender();
      },
    },
    classSubmitButton: {
      type: String,
      default: undefined,
    },
  },
  initialState: {
    renderPlanned: false,
    store: null,
  },
  created(): void {
    this.store = StoreService.getStore(this.element.getAttribute('store'));
    if (!this.store) {
      this.store = StoreService.getInstance();
    }
    this.planRender();
  },
  attached(): void {
    // Render again when the user logs in after the first render
    this.cleanupAuth = AuthFetchResolver.onAuthActivated(() =>
      this.planRender(),
    );
  },
  detached(): void {
    this.cleanupAuth?.();
  },
  // Forget the loaded group, so that nothing can be written
  resetMembership(): void {
    this.currentMembers = undefined;
    this.loadedSrc = undefined;
    this.isMember = false;
  },
  async populate() {
    const src = this.resourceId;

    // Retrieve the current user from the current this.store authenticated session
    const currentUserSession = await this.store.session;
    if (!currentUserSession?.webId) return this.resetMembership();

    if (!this.dataTargetSrc) this.userId = await currentUserSession.webId;
    else this.userId = this.dataTargetSrc;

    if (!this.userId || !src) return this.resetMembership();

    // Retrieve the group resource
    const resource = await this.store.getData(src);
    if (src !== this.resourceId) return; // data-src changed in the meantime
    this.resource = resource;
    if (!this.resource) return this.resetMembership();

    // Check if current user is member of this group ?
    const memberPredicate = this.store.getExpandedPredicate(
      'user_set',
      normalizeContext(base_context),
    );
    if (!memberPredicate) return;
    const members = await this.resource[memberPredicate];

    // A group without any member may have no `user_set` at all
    this.currentMembers = [members ?? []].flat().map(member => {
      return { '@id': member['@id'] };
    });
    this.loadedSrc = src;

    // Check if current user is member of this group
    this.isMember = this.currentMembers.some(
      member => member['@id'] === this.userId,
    );
  },
  planRender() {
    if (!this.renderPlanned) {
      this.renderPlanned = true;
      setTimeout(() => {
        this.render();
        this.renderPlanned = false;
      });
    }
  },
  changeMembership(e: Event) {
    e.stopPropagation();
    if (!this.dataSrc) return;
    this.performAction(); // In validationMixin, method defining what to do according to the present attributes
  },
  async joinGroup() {
    this.currentMembers.push({ '@id': this.userId });
    const currentRes = {
      '@context': this.context,
      user_set: this.currentMembers,
    };
    return this.store.patch(currentRes, this.dataSrc).then(response => {
      if (!response) {
        console.warn(
          `Error while joining group ${this.dataSrc} for user ${this.userId}`,
        );
        return;
      }
      this.goToNext(null);
      const eventData = {
        detail: { resource: { '@id': this.dataSrc } },
        bubbles: true,
      };
      this.element.dispatchEvent(new CustomEvent('save', eventData));
      this.element.dispatchEvent(new CustomEvent('memberAdded', eventData)); // Deprecated. To remove in 0.15
      this.planRender();
    });
  },
  async leaveGroup() {
    const userSet = this.currentMembers.filter(value => {
      const userId = value['@id'];
      if (userId === this.userId) return false;
      return true;
    });

    const currentRes = {
      '@context': this.context,
      user_set: userSet,
    };
    return this.store.patch(currentRes, this.dataSrc).then(response => {
      if (!response) {
        console.warn(
          `Error while leaving group ${this.dataSrc} for user ${this.userId}`,
        );
        return;
      }
      this.goToNext(null);
      const eventData = {
        detail: { resource: { '@id': this.dataSrc } },
        bubbles: true,
      };
      this.element.dispatchEvent(new CustomEvent('save', eventData));
      this.element.dispatchEvent(new CustomEvent('memberRemoved', eventData)); // Deprecated. To remove in 0.15
      this.planRender();
    });
  },
  async switchMembership() {
    // Never write before the group is loaded, or when nobody is logged in
    const session = await this.store.session;
    if (!session?.webId || this.loadedSrc !== this.dataSrc) return;
    if (this.isMember) {
      return this.leaveGroup();
    }
    return this.joinGroup();
  },
  validateModal() {
    // Send method to validationMixin, used by the dialog modal and performAction method
    return this.switchMembership();
  },
  update() {
    this.render();
  },
  render: trackRenderAsync(async function (): Promise<void> {
    await this.populate();
    let button = html``;
    if (this.isMember) {
      button = html`
          <solid-ac-checker data-src="${this.dataSrc}"
                permission="acl:Read"
                class=${ifDefined(`${this.classSubmitButton ? `leave ${this.classSubmitButton}` : 'leave'}`)}
              >
            <button @click=${this.changeMembership.bind(this)}>${this.dataLeaveLabel || this.t('solid-leave-group.button')}</button>
            ${this.getModalDialog()}
          </solid-ac-checker>
          `;
    } else {
      button = html`
          <solid-ac-checker data-src="${this.dataSrc}"
                permission="acl:Read"
                class=${ifDefined(`${this.classSubmitButton ? `join ${this.classSubmitButton}` : 'join'}`)}
              >
            <button @click=${this.changeMembership.bind(this)}>${this.dataJoinLabel || this.t('solid-join-group.button')}</button>
            ${this.getModalDialog()}
          </solid-ac-checker>
          `;
    }
    render(button, this.element);
  }, 'SolidMembership:render'),
};

Sib.register(SolidMembership);
