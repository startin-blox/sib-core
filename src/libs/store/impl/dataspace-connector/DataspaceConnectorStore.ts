import type * as JSONLDContextParser from 'jsonld-context-parser';
import { AuthFetchResolver } from '../../auth/AuthFetchResolver.ts';
import { LocalKeycloakAuthManager } from '../../auth/LocalKeycloakAuthManager.ts';
import type { CacheManagerInterface } from '../../cache/CacheManager.ts';
import { InMemoryCacheManager } from '../../cache/InMemory.ts';
import { platform } from '../../platform/index.ts';
import type { ServerPaginationOptions } from '../../shared/options/server-pagination.ts';
import type { ServerSearchOptions } from '../../shared/options/server-search.ts';
import {
  type StoreSubscriber,
  Subscriptions,
} from '../../shared/subscriptions.ts';
import type { IStore, Resource, StoreConfig } from '../../shared/types.ts';

import type {
  Asset,
  AssetAgreementMapping,
  AssetInput,
  CatalogRequest,
  CatalogResponse,
  ContractAgreement,
  ContractDefinition,
  ContractDefinitionInput,
  ContractNegotiationResponse,
  DataAddress,
  Dataset,
  DataspaceConnectorConfig,
  EDRDataAddress,
  EDRRequest,
  EDRResponse,
  OdrlPolicy,
  PolicyDefinition,
  PolicyDefinitionInput,
  TransferProcess,
  TransferRequest,
} from './types.ts';
import { AssetValidationError } from './types.ts';

export class DataspaceConnectorStore implements IStore<Resource> {
  cache: CacheManagerInterface;
  session: Promise<any> | undefined;
  headers?: object;
  readonly subscriptions = new Subscriptions();

  private config: DataspaceConnectorConfig;
  private authToken: string | null = null;
  private contractNegotiations: Map<string, ContractNegotiationResponse> =
    new Map();
  private transferProcesses: Map<string, TransferProcess> = new Map();
  private contractAgreements: Map<string, ContractAgreement> = new Map();
  private assetAgreements: Map<string, AssetAgreementMapping> = new Map();
  private edrTokens: Map<string, EDRDataAddress> = new Map();
  private _fetch: typeof fetch;
  // @ts-ignore assigned in constructor, used for cleanup lifecycle
  private cleanupAuth?: () => void;
  private _oauth2BearerToken: string | null = null;
  private _oauth2TokenExpiresAt = 0;
  // Local Keycloak auth manager for user-specific silent auth
  private _localKeycloakAuth: LocalKeycloakAuthManager | null = null;

  constructor(config: DataspaceConnectorConfig) {
    this.validateConfig(config);
    this.config = config;
    this.cache = config.options?.cacheManager ?? new InMemoryCacheManager();
    this.session = config.options?.session;
    this.headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };

    const authFetch = AuthFetchResolver.getAuthFetch();
    this._fetch = authFetch.bind ? authFetch.bind(globalThis) : authFetch;
    console.debug(
      '[DSC] constructor: authFetch resolved, is native fetch?',
      authFetch === fetch,
    );
    this.cleanupAuth = AuthFetchResolver.onAuthActivated(
      this._resolveFetch.bind(this),
    );

    // Initialize LocalKeycloakAuthManager if config is provided
    if (config.localKeycloakConfig) {
      console.log(
        '[DSC] Initializing LocalKeycloakAuthManager for silent user-specific auth',
      );
      this._localKeycloakAuth = new LocalKeycloakAuthManager(
        config.localKeycloakConfig,
      );
    }
  }

  private _resolveFetch = (event: any) => {
    console.debug('[DSC] onAuthActivated fired, detail:', event.detail);
    if (event.detail?.fetch) {
      this._fetch = event.detail.fetch.bind
        ? event.detail.fetch.bind(globalThis)
        : event.detail.fetch;
      console.debug('[DSC] _fetch updated from auth event');
    }
  };

  /**
   * Merge the config's additionalContext (if any) into a given @context value.
   * Handles both object and array forms of @context.
   */
  private mergeContext(
    base: Record<string, string> | string[],
  ): Record<string, string> | (string | Record<string, string>)[] {
    const extra = this.config.additionalContext;
    if (!extra || Object.keys(extra).length === 0) return base;
    if (Array.isArray(base)) {
      return [...base, extra];
    }
    return { ...base, ...extra };
  }

  /**
   * Create a composite key for asset agreements to avoid collisions
   * when different providers have assets with the same ID.
   * Format: "assetId:providerParticipantId" or just "assetId" if no provider specified
   */
  private _makeAssetAgreementKey(
    assetId: string,
    providerParticipantId?: string,
  ): string {
    if (providerParticipantId) {
      return `${assetId}:${providerParticipantId}`;
    }
    return assetId;
  }

  private validateConfig(config: DataspaceConnectorConfig): void {
    const required = [
      'catalogEndpoint',
      'contractNegotiationEndpoint',
      'transferProcessEndpoint',
      'authMethod',
    ];
    const missing = required.filter(field => !config[field]);
    if (missing.length > 0) {
      throw new Error(`Missing required configuration: ${missing.join(', ')}`);
    }

    // Set default endpoints if not provided
    if (!config.edrsEndpoint) {
      config.edrsEndpoint = config.catalogEndpoint.replace(
        '/catalog/request',
        '/edrs',
      );
    }
    if (!config.publicEndpoint) {
      // Try to derive from config endpoint
      if (config.endpoint) {
        const baseUrl = config.endpoint.replace('/management', '');
        config.publicEndpoint = `${baseUrl}/public`;
      }
    }
  }

  // Core IStore interface implementation
  async getData(args: any): Promise<Resource | null> {
    if ('targetType' in args) {
      return (await this.getCatalog(args.targetType)) as Resource | null;
    }
    return await this.get(args.id, args.serverPagination, args.serverSearch);
  }

  async get(
    id: string,
    _serverPagination?: ServerPaginationOptions,
    _serverSearch?: ServerSearchOptions,
  ): Promise<Resource | null> {
    // Check cache first
    const cached = await this.cache.get(id);
    if (cached) return cached;

    try {
      // Attempt to fetch through contract negotiation + transfer
      const resource = await this.fetchThroughDataspace(id);
      if (resource) {
        await this.cacheResource(id, resource);
      }
      return resource;
    } catch (error) {
      console.error(`Failed to fetch resource ${id}:`, error);
      return null;
    }
  }

  subscribe(id: string, callback: StoreSubscriber): () => void {
    return this.subscriptions.subscribe(id, callback);
  }

  /** Resource from the cache, or from the catalogue */
  async loadResource(id: string): Promise<Resource | null> {
    const cached = await this.cache.get(id);
    if (cached) return cached;
    // `get` answers null for a failure too
    if (!(await this.getCatalog())) throw new Error('Catalog request failed');
    return (await this.cache.get(id)) ?? null;
  }

  // Dataspace Protocol specific methods

  /**
   * Request catalog from dataspace participant (v3 compatible)
   */
  async getCatalog(
    counterPartyAddress?: string,
  ): Promise<CatalogResponse | null> {
    await this.ensureAuthenticated();

    const catalogRequest: CatalogRequest =
      this.buildV3CatalogRequest(counterPartyAddress);

    const response = await this.fetchAuthn(this.config.catalogEndpoint, {
      method: 'POST',
      headers: this.headers,
      body: JSON.stringify(catalogRequest),
    });

    if (!response.ok) {
      console.error(
        `Catalog request failed: ${response.status} ${response.statusText}`,
      );
      const errorText = await response.text();
      console.error('Error response:', errorText);
      return null;
    }

    const catalog = await response.json();

    // Cache the catalog itself
    if (catalog['@id']) {
      await this.cache.set(catalog['@id'], catalog);
    }

    // Cache each dataset by its ID for individual retrieval
    if (catalog['dcat:dataset'] && Array.isArray(catalog['dcat:dataset'])) {
      for (const dataset of catalog['dcat:dataset']) {
        if (dataset['@id']) {
          await this.cache.set(dataset['@id'], dataset);
        }
      }
    }

    const datasets = Array.isArray(catalog['dcat:dataset'])
      ? catalog['dcat:dataset']
      : [];
    this.subscriptions.notify(
      [catalog, ...datasets].map(item => item['@id']).filter(Boolean),
    );

    return catalog;
  }

  /**
   * Negotiate contract for dataset access
   */
  async negotiateContract(
    counterPartyAddress: string,
    _offerId: string,
    policy: OdrlPolicy,
    counterPartyId?: string,
    protocol?: string,
  ): Promise<string> {
    await this.ensureAuthenticated();

    console.log(
      '[DataspaceConnectorStore] Received policy for negotiation:',
      policy,
    );
    console.log('[DataspaceConnectorStore] Policy keys:', Object.keys(policy));

    // Clean policy object - remove numeric keys that might come from array conversion
    const cleanPolicy: any = {};
    for (const key in policy) {
      // Skip numeric string keys (from array indices like "0", "1", etc.)
      if (!/^\d+$/.test(key)) {
        cleanPolicy[key] = policy[key];
      } else {
        console.warn(
          `[DataspaceConnectorStore] Removing numeric key "${key}" from policy`,
        );
      }
    }

    console.log(
      '[DataspaceConnectorStore] Cleaned policy keys:',
      Object.keys(cleanPolicy),
    );

    // Determine the target (asset ID) - use _offerId parameter or extract from policy
    const targetAssetId =
      _offerId ||
      cleanPolicy.target ||
      cleanPolicy['odrl:target'] ||
      policy.target ||
      policy['odrl:target'];

    if (!targetAssetId) {
      console.warn(
        '[DataspaceConnectorStore] No target asset ID found for negotiation',
      );
    }

    const negotiationRequest = {
      '@context': this.mergeContext({
        '@vocab': 'https://w3id.org/edc/v0.0.1/ns/',
      }),
      '@type': 'ContractRequest',
      counterPartyAddress,
      counterPartyId: counterPartyId,
      protocol:
        protocol ?? this.config.dspProtocol ?? 'dataspace-protocol-http',
      policy: {
        '@context': 'http://www.w3.org/ns/odrl.jsonld',
        ...cleanPolicy, // Spread cleaned policy fields (no numeric keys)
        // MUST be Offer for contract negotiations (not Set)
        '@type': 'odrl:Offer',
        assigner:
          cleanPolicy.assigner ||
          policy.assigner ||
          counterPartyId ||
          'provider',
        // MUST have target set to the asset ID
        target: targetAssetId,
        'odrl:target': targetAssetId,
        // EDC checks offer ≡ agreement by strict equality — all three rule
        // arrays must be present (empty), else "Policy ... is not equal" raises.
        'odrl:permission':
          cleanPolicy['odrl:permission'] ?? cleanPolicy.permission ?? [],
        'odrl:prohibition':
          cleanPolicy['odrl:prohibition'] ?? cleanPolicy.prohibition ?? [],
        'odrl:obligation':
          cleanPolicy['odrl:obligation'] ?? cleanPolicy.obligation ?? [],
      },
    };

    console.log(
      '[DataspaceConnectorStore] Contract negotiation request:',
      JSON.stringify(negotiationRequest, null, 2),
    );

    console.log(
      '[DataspaceConnectorStore] 🔍 POSTing negotiation to consumer connector:',
      this.config.contractNegotiationEndpoint,
    );

    const response = await this.fetchAuthn(
      this.config.contractNegotiationEndpoint,
      {
        method: 'POST',
        headers: this.headers,
        body: JSON.stringify(negotiationRequest),
      },
    );

    if (!response.ok) {
      const errorText = await response.text();
      console.error(
        `Contract negotiation failed: ${response.status} ${response.statusText}`,
        errorText,
      );
      throw new Error(
        `Contract negotiation failed: ${response.status} ${response.statusText} - ${errorText}`,
      );
    }

    const negotiation: ContractNegotiationResponse = await response.json();
    const negotiationId = negotiation['@id'];

    // Store negotiation for tracking
    this.contractNegotiations.set(negotiationId, negotiation);

    // Return negotiation ID immediately - let caller handle polling
    return negotiationId;
  }

  /**
   * Alias for negotiateContract - for backwards compatibility
   */
  initiateNegotiation(
    counterPartyAddress: string,
    assetId: string,
    policy: OdrlPolicy,
    counterPartyId?: string,
    protocol?: string,
  ): Promise<string> {
    return this.negotiateContract(
      counterPartyAddress,
      assetId,
      policy,
      counterPartyId,
      protocol,
    );
  }

  /**
   * Get negotiation status by ID - public method for component access
   */
  getNegotiationStatus(
    negotiationId: string,
  ): Promise<ContractNegotiationResponse> {
    return this._getNegotiationStatus(negotiationId);
  }

  /**
   * Get contract agreement after negotiation is finalized
   * @param negotiationId - The negotiation ID
   * @param providerParticipantId - Optional provider participant ID to differentiate
   *        assets with the same ID from different providers
   */
  async getContractAgreement(
    negotiationId: string,
    providerParticipantId?: string,
  ): Promise<ContractAgreement | null> {
    await this.ensureAuthenticated();

    try {
      const response = await this.fetchAuthn(
        `${this.config.contractNegotiationEndpoint}/${negotiationId}/agreement`,
        {
          method: 'GET',
          headers: this.headers,
        },
      );

      if (!response.ok) {
        console.error(
          `Failed to get contract agreement: ${response.status} ${response.statusText}`,
        );
        return null;
      }

      const agreement: ContractAgreement = await response.json();

      // Store the agreement
      this.contractAgreements.set(agreement['@id'], agreement);

      // Update asset agreement mapping using composite key to avoid collisions
      // when different providers have assets with the same ID
      const assetId = agreement.assetId;
      if (assetId) {
        const key = this._makeAssetAgreementKey(assetId, providerParticipantId);
        const existing = this.assetAgreements.get(key);
        const mapping: AssetAgreementMapping = {
          assetId,
          providerParticipantId, // Store provider info in mapping
          catalogId: existing?.catalogId,
          agreementId: agreement['@id'],
          agreement,
          negotiationId,
          transferId: existing?.transferId,
          edrToken: existing?.edrToken,
          createdAt: existing?.createdAt || Date.now(),
          lastUpdated: Date.now(),
        };
        this.assetAgreements.set(key, mapping);
      }

      return agreement;
    } catch (error) {
      console.error('Error retrieving contract agreement:', error);
      return null;
    }
  }

  /**
   * Get stored contract agreement for an asset
   * @param assetId - The asset ID
   * @param providerParticipantId - Optional provider participant ID to differentiate
   *        assets with the same ID from different providers
   */
  getStoredContractAgreement(
    assetId: string,
    providerParticipantId?: string,
  ): ContractAgreement | null {
    const key = this._makeAssetAgreementKey(assetId, providerParticipantId);
    const mapping = this.assetAgreements.get(key);
    return mapping?.agreement || null;
  }

  /**
   * Fetch all contract negotiations from the EDC connector
   */
  async getAllContractNegotiations(): Promise<any[]> {
    await this.ensureAuthenticated();

    try {
      // Try EDC v3 request endpoint format
      const requestEndpoint = `${this.config.contractNegotiationEndpoint}/request`;

      const response = await this.fetchAuthn(requestEndpoint, {
        method: 'POST',
        headers: this.headers,
        body: JSON.stringify({
          '@context': this.mergeContext({
            '@vocab': 'https://w3id.org/edc/v0.0.1/ns/',
          }),
          '@type': 'QuerySpec',
          offset: 0,
          limit: 1000,
        }),
      });

      if (!response.ok) {
        //Surface the real POST failure instead (e.g. 401/403 = bad X-Api-Key / bearer.
        const body = await response.text().catch(() => '');
        console.warn(
          `Failed to fetch contract negotiations: ${response.status} ${response.statusText}${
            body ? ` — ${body}` : ''
          }`,
        );
        return [];
      }

      const data = await response.json();
      return Array.isArray(data) ? data : data.items || [];
    } catch (error) {
      console.error('Error fetching contract negotiations:', error);
      return [];
    }
  }

  /**
   * Load existing agreements from EDC connector
   */
  async loadExistingAgreements(): Promise<void> {
    try {
      const negotiations = await this.getAllContractNegotiations();

      let _loadedCount = 0;
      for (const negotiation of negotiations) {
        // Only process finalized/agreed negotiations
        if (
          negotiation.state === 'FINALIZED' ||
          negotiation.state === 'AGREED'
        ) {
          try {
            const agreement = await this.getContractAgreement(
              negotiation['@id'],
            );
            if (agreement) {
              _loadedCount++;
            }
          } catch (error) {
            console.warn(
              `⚠️ Failed to load agreement for negotiation ${negotiation['@id']}:`,
              error,
            );
          }
        }
      }
    } catch (error) {
      console.error('Error loading existing agreements:', error);
    }
  }

  /**
   * Get all stored asset-agreement mappings
   */
  getAllAssetAgreements(): AssetAgreementMapping[] {
    return Array.from(this.assetAgreements.values());
  }

  /**
   * Get existing agreement for a specific asset
   * @param assetId - The asset ID
   * @param providerParticipantId - Optional provider participant ID to differentiate
   *        assets with the same ID from different providers
   */
  getAssetAgreement(
    assetId: string,
    providerParticipantId?: string,
  ): AssetAgreementMapping | null {
    const key = this._makeAssetAgreementKey(assetId, providerParticipantId);
    return this.assetAgreements.get(key) || null;
  }

  /**
   * Check if there's an existing valid agreement for the given asset
   * @param assetId - The asset ID
   * @param providerParticipantId - Optional provider participant ID to differentiate
   *        assets with the same ID from different providers
   */
  hasValidAgreement(assetId: string, providerParticipantId?: string): boolean {
    const agreement = this.getAssetAgreement(assetId, providerParticipantId);
    return agreement !== null;
  }

  /**
   * Initiate transfer process for contracted dataset
   */
  async initiateTransfer(
    counterPartyAddress: string,
    contractId: string,
    dataDestination: DataAddress,
  ): Promise<string> {
    await this.ensureAuthenticated();

    const transferRequest: TransferRequest = {
      '@context': this.mergeContext([
        'https://w3id.org/edc/v0.0.1/ns/',
        'https://w3id.org/dspace/2024/1/context.json',
      ]),
      '@type': 'https://w3id.org/edc/v0.0.1/ns/TransferRequestMessage',
      counterPartyAddress,
      contractId,
      dataDestination,
    };

    const response = await this.fetchAuthn(
      this.config.transferProcessEndpoint,
      {
        method: 'POST',
        headers: this.headers,
        body: JSON.stringify(transferRequest),
      },
    );

    if (!response.ok) {
      throw new Error(
        `Transfer initiation failed: ${response.status} ${response.statusText}`,
      );
    }

    const transfer: TransferProcess = await response.json();
    const transferId = transfer['@id'];

    // Store transfer for tracking
    this.transferProcesses.set(transferId, transfer);

    return transferId;
  }

  /**
   * Initiate EDR transfer request for HttpProxy data destination
   * @param assetId - The asset ID
   * @param counterPartyAddress - The counter party address
   * @param contractId - The contract ID
   * @param providerParticipantId - Optional provider participant ID to differentiate
   *        assets with the same ID from different providers
   */
  async initiateEDRTransfer(
    assetId: string,
    counterPartyAddress: string,
    contractId: string,
    providerParticipantId?: string,
    protocol?: string,
  ): Promise<string> {
    await this.ensureAuthenticated();

    const edrRequest: EDRRequest = {
      '@context': this.mergeContext({
        '@vocab': 'https://w3id.org/edc/v0.0.1/ns/',
      }),
      '@type': 'https://w3id.org/edc/v0.0.1/ns/TransferRequest',
      assetId,
      protocol:
        protocol ?? this.config.dspProtocol ?? 'dataspace-protocol-http',
      counterPartyAddress,
      contractId,
      transferType: 'HttpData-PULL',
      dataDestination: {
        type: 'HttpProxy',
      },
    };

    const response = await this.fetchAuthn(
      this.config.transferProcessEndpoint,
      {
        method: 'POST',
        headers: this.headers,
        body: JSON.stringify(edrRequest),
      },
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `EDR transfer initiation failed: ${response.status} ${response.statusText} - ${errorText}`,
      );
    }

    const edrResponse: EDRResponse = await response.json();
    const transferId = edrResponse['@id'];

    // Update asset agreement mapping with transfer ID using composite key
    const key = this._makeAssetAgreementKey(assetId, providerParticipantId);
    const mapping = this.assetAgreements.get(key);
    if (mapping) {
      mapping.transferId = transferId;
      mapping.lastUpdated = Date.now();
      this.assetAgreements.set(key, mapping);
    }

    return transferId;
  }

  /**
   * Get EDR token using transfer process ID with polling
   */
  async getEDRToken(
    transferId: string,
    maxRetries = 10,
    retryDelay = 2000,
  ): Promise<EDRDataAddress | null> {
    await this.ensureAuthenticated();

    const edrsEndpoint =
      this.config.edrsEndpoint ||
      this.config.catalogEndpoint.replace('/catalog/request', '/edrs');

    const requestUrl = `${edrsEndpoint}/${transferId}/dataaddress`;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const response = await this.fetchAuthn(requestUrl, {
          method: 'GET',
          headers: this.headers,
        });

        if (response.ok) {
          const edrDataAddress: EDRDataAddress = await response.json();

          // Store the EDR token
          this.edrTokens.set(transferId, edrDataAddress);

          // Update asset agreement mapping with EDR token
          const assetMapping = Array.from(this.assetAgreements.values()).find(
            mapping => mapping.transferId === transferId,
          );
          if (assetMapping) {
            assetMapping.edrToken = edrDataAddress.authorization;
            assetMapping.lastUpdated = Date.now();
          }

          return edrDataAddress;
        }

        const errorText = await response.text();
        let errorObj: any;
        try {
          errorObj = JSON.parse(errorText);
        } catch (_e) {
          errorObj = { message: errorText };
        }

        console.warn(
          `⚠️ EDR token attempt ${attempt}/${maxRetries} failed: ${response.status} ${response.statusText}`,
          errorObj,
        );

        // If this is a 404 (not found) and we have more retries, wait and try again
        if (response.status === 404 && attempt < maxRetries) {
          await new Promise(resolve => setTimeout(resolve, retryDelay));
          continue;
        }

        // For other errors or final attempt, throw error
        console.error(
          `❌ Final EDR token retrieval failed: ${response.status} ${response.statusText}`,
          errorObj,
        );
        console.error(`🔗 Request URL: ${requestUrl}`);
        console.error(`🆔 Transfer ID used: ${transferId}`);

        throw new Error(
          `EDR token retrieval failed: ${response.status} ${response.statusText} - ${errorObj.message || errorText}`,
        );
      } catch (error) {
        if (attempt === maxRetries) {
          throw error;
        }
        console.warn(
          `⚠️ EDR token attempt ${attempt}/${maxRetries} error:`,
          error,
        );
        await new Promise(resolve => setTimeout(resolve, retryDelay));
      }
    }

    // Should not reach here
    throw new Error(
      `Failed to retrieve EDR token after ${maxRetries} attempts`,
    );
  }

  /**
   * Get stored EDR token for a transfer ID
   */
  getStoredEDRToken(transferId: string): EDRDataAddress | null {
    return this.edrTokens.get(transferId) || null;
  }

  /**
   * Fetch data using EDR token through the provider's public endpoint
   */
  async fetchWithEDRToken(
    edrDataAddress: EDRDataAddress,
    additionalPath?: string,
  ): Promise<any> {
    const { endpoint, authorization } = edrDataAddress;

    // Build the URL - if additionalPath is provided, append it to the endpoint
    const url = additionalPath ? `${endpoint}${additionalPath}` : endpoint;

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: authorization, // Use the JWT token directly (not Bearer prefix)
          Accept: 'application/json',
        },
        mode: 'cors',
      });

      if (!response.ok) {
        throw new Error(
          `EDR data fetch failed: ${response.status} ${response.statusText}`,
        );
      }

      return await response.json();
    } catch (error) {
      console.error('Error fetching data with EDR token:', error);
      throw error;
    }
  }

  /**
   * Complete flow: negotiate -> agreement -> transfer -> EDR -> data access
   * @param assetId - The asset ID
   * @param counterPartyAddress - The counter party address
   * @param policy - The ODRL policy
   * @param counterPartyId - Optional counter party ID (provider participant ID)
   * @param additionalPath - Optional additional path
   */
  async accessAssetData(
    assetId: string,
    counterPartyAddress: string,
    policy: OdrlPolicy,
    counterPartyId?: string,
    additionalPath?: string,
  ): Promise<any> {
    try {
      // Check if we already have an EDR token for this asset (using composite key)
      const key = this._makeAssetAgreementKey(assetId, counterPartyId);
      const existingMapping = this.assetAgreements.get(key);
      if (existingMapping?.edrToken && existingMapping.transferId) {
        const edrDataAddress = this.edrTokens.get(existingMapping.transferId);
        if (edrDataAddress) {
          return await this.fetchWithEDRToken(edrDataAddress, additionalPath);
        }
      }
      const negotiationId = await this.negotiateContract(
        counterPartyAddress,
        assetId,
        policy,
        counterPartyId,
      );
      // Note: In practice, the component should poll getNegotiationStatus()
      // until state is FINALIZED before proceeding

      return { negotiationId, status: 'negotiation_initiated' };
    } catch (error) {
      console.error('Error in complete asset access flow:', error);
      throw error;
    }
  }

  /**
   * Continue asset access flow after negotiation is finalized
   * @param negotiationId - The negotiation ID
   * @param assetId - The asset ID
   * @param counterPartyAddress - The counter party address
   * @param additionalPath - Optional additional path
   * @param providerParticipantId - Optional provider participant ID to differentiate
   *        assets with the same ID from different providers
   */
  async continueAssetAccess(
    negotiationId: string,
    assetId: string,
    counterPartyAddress: string,
    additionalPath?: string,
    providerParticipantId?: string,
  ): Promise<any> {
    try {
      const agreement = await this.getContractAgreement(
        negotiationId,
        providerParticipantId,
      );
      if (!agreement) {
        throw new Error('Failed to retrieve contract agreement');
      }
      const transferId = await this.initiateEDRTransfer(
        assetId,
        counterPartyAddress,
        agreement['@id'],
        providerParticipantId,
      );
      const edrDataAddress = await this.getEDRToken(transferId);
      if (!edrDataAddress) {
        throw new Error('Failed to retrieve EDR token');
      }
      const data = await this.fetchWithEDRToken(edrDataAddress, additionalPath);

      return data;
    } catch (error) {
      console.error('Error continuing asset access flow:', error);
      throw error;
    }
  }

  /**
   * Access asset data for an asset that already has stored agreement and EDR token
   * @param assetId - The asset ID
   * @param additionalPath - Optional additional path
   * @param providerParticipantId - Optional provider participant ID to differentiate
   *        assets with the same ID from different providers
   */
  async accessStoredAssetData(
    assetId: string,
    additionalPath?: string,
    providerParticipantId?: string,
  ): Promise<any> {
    const key = this._makeAssetAgreementKey(assetId, providerParticipantId);
    const mapping = this.assetAgreements.get(key);
    if (!mapping?.transferId) {
      throw new Error(`No stored transfer information for asset: ${assetId}`);
    }

    const edrDataAddress = this.edrTokens.get(mapping.transferId);
    if (!edrDataAddress) {
      throw new Error(`No stored EDR token for asset: ${assetId}`);
    }

    return await this.fetchWithEDRToken(edrDataAddress, additionalPath);
  }

  /**
   * Auto-negotiated contract info returned when fetchProtectedResource triggers negotiation
   */
  public static readonly AUTO_NEGOTIATED_CONTRACT_KEY =
    '__autoNegotiatedContract';

  /**
   * Fetch a protected resource from a provider using the Policy Discovery Pattern (449 Retry With).
   * This method automatically handles contract negotiation if the resource requires an agreement.
   *
   * Flow:
   * 1. Request resource with DSP headers (DSP-PARTICIPANT-ID, DSP-CONSUMER-CONNECTORURL)
   * 2. If 200 OK → Return data
   * 3. If 449 Retry With → Extract suggested policies
   * 4. Select best policy (highest openness score)
   * 5. Initiate contract negotiation
   * 6. Poll negotiation status until FINALIZED
   * 7. Get contract agreement ID
   * 8. Retry original request with DSP-AGREEMENT-ID header
   * 9. Return data with contract info (if auto-negotiated)
   *
   * @param resourceUrl - The full URL of the protected resource on the provider
   * @param consumerParticipantId - The consumer's decentralized identifier (DID)
   * @param consumerConnectorUrl - The consumer's connector URL (sent as DSP-CONSUMER-CONNECTORURL header)
   * @param providerConnectorUrl - The provider's connector URL (used for negotiation)
   * @param existingAgreementId - Optional existing agreement ID to skip negotiation
   * @param maxNegotiationRetries - Maximum attempts to poll negotiation status (default: 30)
   * @param negotiationRetryDelay - Milliseconds between negotiation status checks (default: 2000)
   * @returns The protected resource data. If auto-negotiation occurred, the result will have
   *          an __autoNegotiatedContract property with contract details for storage.
   * @throws Error if the resource cannot be accessed or negotiation fails
   */
  async fetchProtectedResource(
    resourceUrl: string,
    consumerParticipantId: string,
    consumerConnectorUrl: string,
    providerConnectorUrl: string,
    existingAgreementId?: string,
    maxNegotiationRetries = 30,
    negotiationRetryDelay = 2000,
  ): Promise<any> {
    console.log(`🔐 Requesting protected resource: ${resourceUrl}`);

    // Step 1: Try to fetch with existing agreement if provided
    if (existingAgreementId) {
      console.log(`📜 Using existing agreement: ${existingAgreementId}`);
      return await this._fetchWithAgreement(
        resourceUrl,
        consumerParticipantId,
        consumerConnectorUrl,
        existingAgreementId,
      );
    }

    // Step 2: Try initial fetch - might succeed without agreement or return 449
    const initialResponse = await fetch(resourceUrl, {
      method: 'GET',
      headers: {
        'DSP-PARTICIPANT-ID': consumerParticipantId,
        'DSP-CONSUMER-CONNECTORURL': consumerConnectorUrl,
        Accept: 'application/ld+json',
      },
      mode: 'cors',
    });

    // If 200 OK, resource doesn't require agreement
    if (initialResponse.ok) {
      const data = await initialResponse.json();
      console.log('✅ Resource accessed successfully (no agreement required)');
      return data;
    }

    // If not 449, throw error
    if (initialResponse.status !== 449) {
      const errorText = await initialResponse.text();
      throw new Error(
        `Unexpected response: ${initialResponse.status} ${initialResponse.statusText} - ${errorText}`,
      );
    }

    // Step 3: Handle 449 - negotiate and retry
    const contractInfo = await this._handlePolicyDiscovery(
      initialResponse,
      providerConnectorUrl,
      maxNegotiationRetries,
      negotiationRetryDelay,
    );

    // Step 4: Fetch with the obtained agreement
    console.log('🔄 Retrying resource request with agreement...');
    const data = await this._fetchWithAgreement(
      resourceUrl,
      consumerParticipantId,
      consumerConnectorUrl,
      contractInfo.agreementId,
    );

    // Attach auto-negotiated contract info to the result for callers to save
    if (data && typeof data === 'object') {
      data[DataspaceConnectorStore.AUTO_NEGOTIATED_CONTRACT_KEY] = {
        agreementId: contractInfo.agreementId,
        negotiationId: contractInfo.negotiationId,
        assetId: contractInfo.assetId,
        providerId: contractInfo.providerId,
        providerConnectorUrl,
        policy: contractInfo.policy,
        resourceUrl,
      };
    }

    return data;
  }

  /**
   * Handle Policy Discovery Pattern (449 response) - negotiate and obtain agreement
   * Returns full contract info for storage by callers
   */
  private async _handlePolicyDiscovery(
    initialResponse: Response,
    providerConnectorUrl: string,
    maxNegotiationRetries: number,
    negotiationRetryDelay: number,
  ): Promise<{
    agreementId: string;
    negotiationId: string;
    assetId: string;
    providerId: string;
    policy: any;
  }> {
    // Parse the 449 response
    console.log('📋 Contract negotiation required (449 response)');
    const errorResponse = await initialResponse.json();

    // Extract suggested policies
    const suggestedPolicies = errorResponse.suggested_policies;
    if (!suggestedPolicies || suggestedPolicies.length === 0) {
      throw new Error('No suggested policies returned in 449 response');
    }

    // Select the best policy (highest openness score)
    const bestPolicy = suggestedPolicies.reduce((best: any, current: any) => {
      return current.openness_score > best.openness_score ? current : best;
    });

    console.log(
      `📜 Selected policy: ${bestPolicy.policy_id} (openness: ${bestPolicy.openness_score})`,
    );

    // Use provider_id from 449 response as the counterPartyId (assigner)
    // The participant_id in 449 response is the consumer's ID, not the provider's
    const providerId =
      errorResponse.provider_id || errorResponse.participant_id;
    const assetId = errorResponse.asset_id;
    console.log(`🏢 Provider ID for negotiation: ${providerId}`);

    // Initiate contract negotiation
    console.log('🤝 Initiating contract negotiation...');
    const negotiationId = await this.negotiateContract(
      providerConnectorUrl,
      assetId,
      bestPolicy.policy,
      providerId, // Use provider_id, not participant_id (consumer)
    );

    console.log(`📝 Negotiation initiated: ${negotiationId}`);

    // Poll for negotiation completion
    for (let attempt = 1; attempt <= maxNegotiationRetries; attempt++) {
      await new Promise(resolve => setTimeout(resolve, negotiationRetryDelay));

      const status = await this._getNegotiationStatus(negotiationId);
      console.log(
        `⏳ Negotiation status (${attempt}/${maxNegotiationRetries}): ${status.state}`,
      );

      if (status.state === 'FINALIZED') {
        // Pass providerId to properly key the agreement mapping
        const agreement = await this.getContractAgreement(
          negotiationId,
          providerId,
        );
        if (!agreement) {
          throw new Error(
            `Failed to retrieve contract agreement for negotiation ${negotiationId}`,
          );
        }

        console.log(`✅ Agreement obtained: ${agreement['@id']}`);

        // Return full contract info for storage
        return {
          agreementId: agreement['@id'],
          negotiationId,
          assetId,
          providerId,
          policy: bestPolicy.policy,
        };
      }

      if (status.state === 'TERMINATED') {
        throw new Error(
          `Negotiation terminated: ${status.errorDetail || 'Unknown reason'}`,
        );
      }
    }

    throw new Error(
      `Negotiation ${negotiationId} failed or timed out after ${maxNegotiationRetries} attempts`,
    );
  }

  /**
   * Fetch a resource using an agreement ID
   */
  private async _fetchWithAgreement(
    resourceUrl: string,
    consumerParticipantId: string,
    providerConnectorUrl: string,
    agreementId: string,
  ): Promise<any> {
    console.log(
      `🔐 Requesting protected resource: ${resourceUrl} (with agreement)`,
    );

    const response = await fetch(resourceUrl, {
      method: 'GET',
      headers: {
        'DSP-PARTICIPANT-ID': consumerParticipantId,
        'DSP-CONSUMER-CONNECTORURL': providerConnectorUrl,
        'DSP-AGREEMENT-ID': agreementId,
        Accept: 'application/ld+json',
      },
      mode: 'cors',
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `Failed to access protected resource: ${response.status} ${response.statusText} - ${errorText}`,
      );
    }

    const data = await response.json();
    console.log('✅ Resource accessed successfully');

    return data;
  }

  /**
   * Complete dataspace flow: catalog -> negotiate -> transfer -> fetch
   */
  private async fetchThroughDataspace(
    resourceId: string,
  ): Promise<Resource | null> {
    try {
      // 1. Get catalog to find dataset
      const catalog = await this.getCatalog();
      if (!catalog) {
        console.error('No catalog available');
        return null;
      }

      // 2. Find dataset in catalog
      const dataset = this.findDatasetInCatalog(catalog, resourceId);
      if (!dataset) {
        console.error(`Dataset ${resourceId} not found in catalog`);
        return null;
      }

      // For demo purposes, return the catalog as a mock resource
      // In a real implementation, you would continue with contract negotiation
      return catalog as any;
    } catch (error) {
      console.error('Dataspace fetch failed:', error);
      return null;
    }
  }

  private findDatasetInCatalog(
    catalog: CatalogResponse,
    resourceId: string,
  ): Dataset | null {
    const datasets = catalog['dcat:dataset'] || [];
    return (
      datasets.find(
        (dataset: Dataset) =>
          dataset['@id'] === resourceId ||
          dataset['dcat:distribution']?.some(
            (dist: any) => dist['@id'] === resourceId,
          ),
      ) || null
    );
  }

  // Remove this method since component now handles all polling
  /*private async _waitForNegotiationCompletion(
    negotiationId: string,
  ): Promise<string> {
    const maxAttempts = this.config.retryAttempts || 30;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const status = await this._getNegotiationStatus(negotiationId);

      if (status.state === 'FINALIZED') {
        return status.contractAgreementId || negotiationId;
      }
      if (status.state === 'TERMINATED') {
        throw new Error(
          `Contract negotiation terminated: ${status.errorDetail}`,
        );
      }

      await new Promise(resolve => setTimeout(resolve, 2000));
    }

    throw new Error('Contract negotiation timeout');
  }*/

  private async _getNegotiationStatus(
    negotiationId: string,
  ): Promise<ContractNegotiationResponse> {
    const response = await this.fetchAuthn(
      `${this.config.contractNegotiationEndpoint}/${negotiationId}`,
      { method: 'GET', headers: this.headers },
    );
    return response.json();
  }

  // Authentication management
  private async ensureAuthenticated(): Promise<void> {
    console.log('🔐 [DSP Store] ensureAuthenticated called:', {
      hasAuthToken: !!this.authToken,
      authMethod: this.config.authMethod,
      hasDspApiKey: !!this.config.dspApiKey,
      currentHeaders: Object.keys(this.headers || {}),
    });

    // Only skip if already authenticated with the correct method
    if (this.authToken && this.headers?.['X-Api-Key']) {
      // In dual-header mode (dsp-api-key + bearerTokenProxyEndpoint), check if Bearer token needs refresh
      if (
        this.config.bearerTokenProxyEndpoint &&
        this._isOAuth2TokenExpired()
      ) {
        console.log('🔐 [DSP Store] Bearer token expired, refreshing...');
        // Fall through to refresh Bearer token
      } else {
        console.log('🔐 [DSP Store] Already authenticated, skipping');
        return;
      }
    }

    switch (this.config.authMethod) {
      case 'dsp-api-key': {
        if (!this.config.dspApiKey) {
          throw new Error(
            'DSP API key required but not provided. Set dspApiKey in configuration.',
          );
        }
        this.authToken = this.config.dspApiKey;
        this.headers = {
          ...this.headers,
          'X-Api-Key': this.authToken,
        };
        console.log('🔐 [DSP Store] Set X-Api-Key header');

        // Try to acquire a Bearer token for dual-header mode (X-Api-Key + Bearer)
        // Priority: 1) sib-auth linked provider, 2) Local Keycloak silent auth (deprecated), 3) Proxy endpoint (service account)
        let bearerTokenAcquired = false;

        // 1) Try sib-auth linked provider first (preferred approach)
        if (this.config.linkedProviderId) {
          try {
            const sibAuth = platform.querySelector('sib-auth-oidc') as any;
            if (sibAuth?.getLinkedToken) {
              const linkedToken = await sibAuth.getLinkedToken(
                this.config.linkedProviderId,
              );
              if (linkedToken) {
                this.headers = {
                  ...this.headers,
                  Authorization: `Bearer ${linkedToken}`,
                };
                const linkedProvider = sibAuth.getLinkedProvider(
                  this.config.linkedProviderId,
                );
                const userSub = linkedProvider?.getUserSubject?.() || 'unknown';
                console.log(
                  `🔐 [DSP Store] Set Bearer token header (sib-auth linked provider: ${this.config.linkedProviderId}, user: ${userSub})`,
                );
                bearerTokenAcquired = true;
              }
            } else {
              console.warn(
                '[DSP Store] sib-auth-oidc not found or missing getLinkedToken method',
              );
            }
          } catch (error) {
            console.warn('[DSP Store] sib-auth linked provider failed:', error);
          }
        }

        // 2) Try local Keycloak silent auth (deprecated, for backward compatibility)
        if (!bearerTokenAcquired && this._localKeycloakAuth) {
          try {
            const userToken = await this._localKeycloakAuth.getAccessToken();
            if (userToken) {
              this.headers = {
                ...this.headers,
                Authorization: `Bearer ${userToken}`,
              };
              const userSub = this._localKeycloakAuth.getUserSubject();
              console.log(
                `🔐 [DSP Store] Set Bearer token header (localKeycloakConfig, user: ${userSub})`,
              );
              bearerTokenAcquired = true;
            }
          } catch (error) {
            console.warn(
              '[DSP Store] Local Keycloak silent auth failed, will try proxy fallback:',
              error,
            );
          }
        }

        // 2) Fallback to bearerTokenProxyEndpoint (service account token)
        if (!bearerTokenAcquired && this.config.bearerTokenProxyEndpoint) {
          try {
            const proxyToken = await this._getOrRefreshProxiedToken();
            this.headers = {
              ...this.headers,
              Authorization: `Bearer ${proxyToken}`,
            };
            console.log(
              '🔐 [DSP Store] Set Bearer token header (server-side proxy fallback, service account)',
            );
            bearerTokenAcquired = true;
          } catch (error) {
            console.warn(
              '[DSP Store] Failed to acquire Bearer token via proxy, continuing with X-Api-Key only:',
              error,
            );
          }
        }

        if (
          !bearerTokenAcquired &&
          (this.config.linkedProviderId ||
            this._localKeycloakAuth ||
            this.config.bearerTokenProxyEndpoint)
        ) {
          console.warn(
            '🔐 [DSP Store] No Bearer token acquired, continuing with X-Api-Key only',
          );
        }
        break;
      }

      case 'bearer':
        if (!this.config.bearerToken) {
          throw new Error('Bearer token required but not provided');
        }
        this.authToken = this.config.bearerToken;
        this.headers = {
          ...this.headers,
          Authorization: `Bearer ${this.authToken}`,
        };
        break;

      case 'oauth2':
        this.authToken = await this.getOAuth2Token();
        this.headers = {
          ...this.headers,
          Authorization: `Bearer ${this.authToken}`,
        };
        break;

      case 'delegated':
        if (!this.config.delegatedAuthConfig) {
          throw new Error('Delegated auth config required but not provided');
        }
        this.authToken = await this.getDelegatedAuthToken();
        this.headers = {
          ...this.headers,
          Authorization: `Bearer ${this.authToken}`,
        };
        break;
    }
  }

  private async getOAuth2Token(): Promise<string> {
    if (!this.config.oauth2Config) {
      throw new Error('OAuth2 config required');
    }

    const { tokenEndpoint, clientId, clientSecret, scope } =
      this.config.oauth2Config;

    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
    });

    if (scope) {
      body.append('scope', scope);
    }

    const response = await fetch(tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });

    if (!response.ok) {
      throw new Error(`OAuth2 token request failed: ${response.status}`);
    }

    const data = await response.json();
    return data.access_token;
  }

  /**
   * Acquire a Bearer token via the server-side proxy endpoint.
   * Nginx handles the client_credentials grant and injects the client secret,
   * so no secret ever reaches the browser.
   */
  private async _getOrRefreshProxiedToken(): Promise<string> {
    if (this._oauth2BearerToken && !this._isOAuth2TokenExpired()) {
      return this._oauth2BearerToken;
    }

    if (!this.config.bearerTokenProxyEndpoint) {
      throw new Error('Bearer token proxy endpoint required');
    }

    const response = await fetch(this.config.bearerTokenProxyEndpoint, {
      method: 'POST',
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `Bearer token proxy request failed: ${response.status} - ${errorText}`,
      );
    }

    const data = await response.json();
    const token: string = data.access_token;
    this._oauth2BearerToken = token;
    // Cache with 30s safety margin before actual expiry
    const expiresIn = data.expires_in || 300;
    this._oauth2TokenExpiresAt = Date.now() + (expiresIn - 30) * 1000;

    return token;
  }

  private _isOAuth2TokenExpired(): boolean {
    return !this._oauth2BearerToken || Date.now() >= this._oauth2TokenExpiresAt;
  }

  private async getDelegatedAuthToken(): Promise<string> {
    if (!this.config.delegatedAuthConfig) {
      throw new Error('Delegated auth config required');
    }

    const { identityProviderEndpoint, clientId, clientSecret } =
      this.config.delegatedAuthConfig;

    if (!clientId || !clientSecret) {
      throw new Error(
        'Client ID and secret required for delegated authentication',
      );
    }

    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
    });

    const response = await fetch(identityProviderEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });

    if (!response.ok) {
      throw new Error(
        `Delegated auth token request failed: ${response.status}`,
      );
    }

    const data = await response.json();
    return data.access_token;
  }

  private buildV3CatalogRequest(counterPartyAddress?: string): CatalogRequest {
    const apiVersion = this.config.apiVersion || 'v3';

    if (apiVersion === 'v3') {
      return {
        '@context': this.mergeContext({
          '@vocab': 'https://w3id.org/edc/v0.0.1/ns/',
          edc: 'https://w3id.org/edc/v0.0.1/ns/',
          dcat: 'https://www.w3.org/ns/dcat#',
          dct: 'https://purl.org/dc/terms/',
          odrl: 'http://www.w3.org/ns/odrl/2/',
        }),
        '@type': 'CatalogRequestMessage',
        counterPartyAddress: counterPartyAddress || this.getProtocolEndpoint(),
        protocol: this.config.dspProtocol ?? 'dataspace-protocol-http',
      } as any;
    }
    // v2 format (legacy)
    return {
      '@context': this.mergeContext([
        'https://w3id.org/edc/v0.0.1/ns/',
        'https://w3id.org/dspace/2024/1/context.json',
      ]),
      '@type': 'https://w3id.org/edc/v0.0.1/ns/CatalogRequestMessage',
      counterPartyAddress: counterPartyAddress || this.config.endpoint || '',
      protocol: this.config.dspProtocol ?? 'dataspace-protocol-http',
    };
  }

  private getProtocolEndpoint(): string {
    // Try to derive protocol endpoint from config
    if (this.config.endpoint) {
      const baseUrl = this.config.endpoint.replace('/management', '');
      return `${baseUrl}/protocol`;
    }
    return this.config.endpoint || '';
  }

  /**
   * Get assets list (v3 compatible - uses POST with QuerySpec)
   */
  async getAssets(querySpec?: any): Promise<any[]> {
    await this.ensureAuthenticated();

    const apiVersion = this.config.apiVersion || 'v3';
    const assetsEndpoint =
      this.config.assetsEndpoint ||
      this.config.catalogEndpoint.replace(
        '/catalog/request',
        apiVersion === 'v3' ? '/assets/request' : '/assets',
      );

    const requestBody = querySpec || this.buildV3QuerySpec();

    const method = apiVersion === 'v3' ? 'POST' : 'GET';
    const requestOptions: any = {
      method,
      headers: this.headers,
    };

    if (method === 'POST') {
      requestOptions.body = JSON.stringify(requestBody);
    }

    const response = await this.fetchAuthn(assetsEndpoint, requestOptions);

    if (!response.ok) {
      console.error(
        `Assets request failed: ${response.status} ${response.statusText}`,
      );
      const errorText = await response.text();
      console.error('Error response:', errorText);
      return [];
    }

    const assets = await response.json();
    const assetsArray = Array.isArray(assets) ? assets : [];

    // Cache each asset by its ID for individual retrieval
    for (const asset of assetsArray) {
      if (asset['@id']) {
        await this.cache.set(asset['@id'], asset);
      }
    }

    return assetsArray;
  }

  /**
   * Get policy definitions (v3 compatible - uses POST with QuerySpec)
   */
  async getPolicyDefinitions(querySpec?: any): Promise<any[]> {
    await this.ensureAuthenticated();

    const apiVersion = this.config.apiVersion || 'v3';
    const policiesEndpoint =
      this.config.policiesEndpoint ||
      this.config.catalogEndpoint.replace(
        '/catalog/request',
        apiVersion === 'v3'
          ? '/policydefinitions/request'
          : '/policydefinitions',
      );

    const requestBody = querySpec || this.buildV3QuerySpec();

    const method = apiVersion === 'v3' ? 'POST' : 'GET';
    const requestOptions: any = {
      method,
      headers: this.headers,
    };

    if (method === 'POST') {
      requestOptions.body = JSON.stringify(requestBody);
    }

    const response = await this.fetchAuthn(policiesEndpoint, requestOptions);

    if (!response.ok) {
      console.error(
        `Policy definitions request failed: ${response.status} ${response.statusText}`,
      );
      const errorText = await response.text();
      console.error('Error response:', errorText);
      return [];
    }

    const policies = await response.json();
    const policiesArray = Array.isArray(policies) ? policies : [];

    // Cache each policy by its ID for individual retrieval
    for (const policy of policiesArray) {
      if (policy['@id']) {
        await this.cache.set(policy['@id'], policy);
      }
    }

    return policiesArray;
  }

  /**
   * Get contract definitions (v3 compatible - uses POST with QuerySpec)
   */
  async getContractDefinitions(querySpec?: any): Promise<any[]> {
    await this.ensureAuthenticated();

    const apiVersion = this.config.apiVersion || 'v3';
    const contractDefsEndpoint =
      this.config.contractDefinitionsEndpoint ||
      this.config.catalogEndpoint.replace(
        '/catalog/request',
        apiVersion === 'v3'
          ? '/contractdefinitions/request'
          : '/contractdefinitions',
      );

    const requestBody = querySpec || this.buildV3QuerySpec();

    const method = apiVersion === 'v3' ? 'POST' : 'GET';
    const requestOptions: any = {
      method,
      headers: this.headers,
    };

    if (method === 'POST') {
      requestOptions.body = JSON.stringify(requestBody);
    }

    const response = await this.fetchAuthn(
      contractDefsEndpoint,
      requestOptions,
    );

    if (!response.ok) {
      console.error(
        `Contract definitions request failed: ${response.status} ${response.statusText}`,
      );
      const errorText = await response.text();
      console.error('Error response:', errorText);
      return [];
    }

    const contracts = await response.json();
    const contractsArray = Array.isArray(contracts) ? contracts : [];

    // Cache each contract definition by its ID for individual retrieval
    for (const contract of contractsArray) {
      if (contract['@id']) {
        await this.cache.set(contract['@id'], contract);
      }
    }

    return contractsArray;
  }

  /**
   * Build standard v3 QuerySpec for list requests
   */
  private buildV3QuerySpec(offset = 0, limit = 50): any {
    return {
      '@context': this.mergeContext({
        '@vocab': 'https://w3id.org/edc/v0.0.1/ns/',
        edc: 'https://w3id.org/edc/v0.0.1/ns/',
      }),
      '@type': 'QuerySpec',
      offset,
      limit,
      filterExpression: [],
      sortField: null,
      sortOrder: 'ASC',
    };
  }

  // =================== ASSETS MANAGEMENT METHODS ===================

  /**
   * Get all assets (alias for existing method)
   */
  async getAllAssets(querySpec?: any): Promise<Asset[]> {
    return this.getAssets(querySpec);
  }

  /**
   * Get single asset by ID
   */
  async getAsset(assetId: string): Promise<Asset | null> {
    await this.ensureAuthenticated();

    const apiVersion = this.config.apiVersion || 'v3';
    const assetsEndpoint =
      this.config.assetsEndpoint ||
      this.config.catalogEndpoint.replace(
        '/catalog/request',
        apiVersion === 'v3' ? '/assets' : '/assets',
      );

    const response = await this.fetchAuthn(`${assetsEndpoint}/${assetId}`, {
      method: 'GET',
      headers: this.headers,
    });

    if (!response.ok) {
      if (response.status === 404) {
        return null;
      }
      throw new Error(
        `Failed to get asset: ${response.status} ${response.statusText}`,
      );
    }

    const asset: Asset = await response.json();

    // Cache the asset (cast to Resource for compatibility)
    if (asset['@id']) {
      await this.cache.set(asset['@id'], asset as Resource);
    }

    return asset;
  }

  /**
   * Create new asset
   */
  async createAsset(assetInput: AssetInput): Promise<Asset> {
    await this.ensureAuthenticated();

    const apiVersion = this.config.apiVersion || 'v3';
    const assetsEndpoint =
      this.config.assetsEndpoint ||
      this.config.catalogEndpoint.replace(
        '/catalog/request',
        apiVersion === 'v3' ? '/assets' : '/assets',
      );

    const assetData: Record<string, unknown> = {
      '@context': this.mergeContext({
        '@vocab': 'https://w3id.org/edc/v0.0.1/ns/',
        edc: 'https://w3id.org/edc/v0.0.1/ns/',
        dcterms: 'http://purl.org/dc/terms/',
        dcat: 'http://www.w3.org/ns/dcat#',
      }),
      '@type': 'Asset',
      '@id': assetInput['@id'],
      properties: assetInput.properties || {},
      dataAddress: assetInput.dataAddress,
    };
    // privateProperties carries secret fields (e.g. oauth2:clientSecret) that
    // the management API never echoes back. Forward only when present.
    if (assetInput.privateProperties) {
      assetData.privateProperties = assetInput.privateProperties;
    }

    const response = await this.fetchAuthn(assetsEndpoint, {
      method: 'POST',
      headers: this.headers,
      body: JSON.stringify(assetData),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `Failed to create asset: ${response.status} ${response.statusText} - ${errorText}`,
      );
    }

    // EDC usually returns the created asset or just success
    let createdAsset: Asset;
    try {
      createdAsset = await response.json();
    } catch {
      // If no response body, construct asset from input
      createdAsset = {
        '@type': 'Asset',
        '@id': assetInput['@id'],
        properties: assetInput.properties,
        dataAddress: assetInput.dataAddress,
        createdAt: Date.now(),
      };
    }

    // Cache the created asset (cast to Resource for compatibility)
    if (createdAsset['@id']) {
      await this.cache.set(createdAsset['@id'], createdAsset as Resource);
    }

    this.subscriptions.notify([createdAsset['@id']]);

    return createdAsset;
  }

  /**
   * Update existing asset
   * Uses DELETE + POST pattern since PUT is not working with EDC v3 API
   * Prevents updates if the asset has active contract agreements or negotiations
   */
  async updateAsset(assetId: string, assetInput: AssetInput): Promise<Asset> {
    await this.ensureAuthenticated();

    // Check if asset has any agreements or negotiations
    const hasAgreement = this.hasValidAgreement(assetId);
    if (hasAgreement) {
      const message = `Cannot update asset ${assetId}: Asset has active contract agreements. Deleting an asset with agreements would invalidate existing contracts. Please terminate or complete all negotiations first.`;
      throw new AssetValidationError(message, assetId, 'update', 'agreements');
    }

    // Check if asset is involved in any negotiations
    const negotiations = await this.getAllContractNegotiations();
    const activeNegotiations = negotiations.filter(
      neg =>
        neg.state !== 'FINALIZED' &&
        neg.state !== 'TERMINATED' &&
        neg.assetId === assetId,
    );

    if (activeNegotiations.length > 0) {
      const message = `Cannot update asset ${assetId}: Asset has ${activeNegotiations.length} active contract negotiation(s). Please wait for negotiations to complete or terminate them first.`;
      throw new AssetValidationError(
        message,
        assetId,
        'update',
        'negotiations',
        {
          negotiationCount: activeNegotiations.length,
          negotiations: activeNegotiations,
        },
      );
    }

    console.log(`⚠️  Using DELETE + POST pattern to update asset ${assetId}`);

    // Step 1: Delete the existing asset (skip agreement check since we already checked above)
    try {
      const deleted = await this.deleteAsset(assetId, true);
      if (!deleted) {
        throw new Error(
          `Failed to delete existing asset ${assetId} for update`,
        );
      }
    } catch (deleteError) {
      // If deleteAsset throws AssetValidationError (from 409), convert it to update operation
      if (deleteError instanceof AssetValidationError) {
        throw new AssetValidationError(
          deleteError.message.replace('Cannot delete', 'Cannot update'),
          assetId,
          'update',
          deleteError.reason,
          deleteError.details,
        );
      }
      throw deleteError;
    }

    // Step 2: Create the asset with new data
    try {
      const updatedAsset = await this.createAsset(assetInput);
      console.log(`✅ Asset ${assetId} updated successfully via DELETE + POST`);
      return updatedAsset;
    } catch (createError) {
      // If creation fails after deletion, we're in a bad state
      console.error(
        `❌ Critical: Failed to recreate asset ${assetId} after deletion`,
        createError,
      );
      const errorMessage =
        createError instanceof Error
          ? createError.message
          : String(createError);
      throw new Error(
        `Failed to recreate asset after deletion: ${errorMessage}. ` +
          `Asset ${assetId} has been deleted but not recreated.`,
      );
    }
  }

  /**
   * Delete asset
   * Prevents deletion if the asset has active contract agreements or negotiations
   */
  async deleteAsset(
    assetId: string,
    skipAgreementCheck = false,
  ): Promise<boolean> {
    await this.ensureAuthenticated();

    // Skip agreement check only when called internally from updateAsset
    if (!skipAgreementCheck) {
      // Check if asset has any agreements or negotiations
      const hasAgreement = this.hasValidAgreement(assetId);
      if (hasAgreement) {
        const message = `Cannot delete asset ${assetId}: Asset has active contract agreements. Deleting an asset with agreements would invalidate existing contracts. Please terminate or complete all negotiations first.`;
        throw new AssetValidationError(
          message,
          assetId,
          'delete',
          'agreements',
        );
      }

      // Check if asset is involved in any negotiations
      const negotiations = await this.getAllContractNegotiations();
      const activeNegotiations = negotiations.filter(
        neg =>
          neg.state !== 'FINALIZED' &&
          neg.state !== 'TERMINATED' &&
          neg.assetId === assetId,
      );

      if (activeNegotiations.length > 0) {
        const message = `Cannot delete asset ${assetId}: Asset has ${activeNegotiations.length} active contract negotiation(s). Please wait for negotiations to complete or terminate them first.`;
        throw new AssetValidationError(
          message,
          assetId,
          'delete',
          'negotiations',
          {
            negotiationCount: activeNegotiations.length,
            negotiations: activeNegotiations,
          },
        );
      }
    }

    const apiVersion = this.config.apiVersion || 'v3';
    const assetsEndpoint =
      this.config.assetsEndpoint ||
      this.config.catalogEndpoint.replace(
        '/catalog/request',
        apiVersion === 'v3' ? '/assets' : '/assets',
      );

    const response = await this.fetchAuthn(`${assetsEndpoint}/${assetId}`, {
      method: 'DELETE',
      headers: this.headers,
    });

    if (!response.ok) {
      const errorText = await response.text();

      // Handle 409 Conflict - Asset has active agreements
      if (response.status === 409) {
        try {
          const errorDetails = JSON.parse(errorText);
          // EDC returns array of error objects: [{"message":"...", "type":"ObjectConflict", ...}]
          const errorMessage =
            Array.isArray(errorDetails) && errorDetails.length > 0
              ? errorDetails[0].message
              : errorText;

          const message = `Cannot delete asset ${assetId}: ${errorMessage}`;
          throw new AssetValidationError(
            message,
            assetId,
            'delete',
            'agreements',
            { apiResponse: errorDetails },
          );
        } catch (parseError) {
          // If JSON parsing fails, throw AssetValidationError with raw text
          if (parseError instanceof AssetValidationError) {
            throw parseError; // Re-throw if it's already our custom error
          }
          const message = `Cannot delete asset ${assetId}: ${errorText}`;
          throw new AssetValidationError(
            message,
            assetId,
            'delete',
            'agreements',
            { rawError: errorText },
          );
        }
      }

      // For other errors, throw generic error
      throw new Error(
        `Failed to delete asset: ${response.status} ${response.statusText} - ${errorText}`,
      );
    }

    // Remove from cache
    await this.cache.delete(assetId);
    this.subscriptions.notify([assetId]);

    // Remove asset agreement mappings
    this.assetAgreements.delete(assetId);

    return true;
  }

  // =================== POLICIES MANAGEMENT METHODS ===================

  /**
   * Get all policy definitions (alias for existing method)
   */
  async getAllPolicies(querySpec?: any): Promise<PolicyDefinition[]> {
    return this.getPolicyDefinitions(querySpec);
  }

  /**
   * Get single policy definition by ID
   */
  async getPolicy(policyId: string): Promise<PolicyDefinition | null> {
    await this.ensureAuthenticated();

    const apiVersion = this.config.apiVersion || 'v3';
    const policiesEndpoint =
      this.config.policiesEndpoint ||
      this.config.catalogEndpoint.replace(
        '/catalog/request',
        apiVersion === 'v3' ? '/policydefinitions' : '/policydefinitions',
      );

    const response = await this.fetchAuthn(`${policiesEndpoint}/${policyId}`, {
      method: 'GET',
      headers: this.headers,
    });

    if (!response.ok) {
      if (response.status === 404) {
        return null;
      }
      throw new Error(
        `Failed to get policy: ${response.status} ${response.statusText}`,
      );
    }

    const policy: PolicyDefinition = await response.json();

    // Cache the policy (cast to Resource for compatibility)
    if (policy['@id']) {
      await this.cache.set(policy['@id'], policy as Resource);
    }

    return policy;
  }

  /**
   * Create new policy definition
   */
  async createPolicy(
    policyInput: PolicyDefinitionInput,
  ): Promise<PolicyDefinition> {
    await this.ensureAuthenticated();

    const apiVersion = this.config.apiVersion || 'v3';
    const policiesEndpoint =
      this.config.policiesEndpoint ||
      this.config.catalogEndpoint.replace(
        '/catalog/request',
        apiVersion === 'v3' ? '/policydefinitions' : '/policydefinitions',
      );

    const policyData = {
      '@context': this.mergeContext({
        '@vocab': 'https://w3id.org/edc/v0.0.1/ns/',
        edc: 'https://w3id.org/edc/v0.0.1/ns/',
        odrl: 'http://www.w3.org/ns/odrl/2/',
        dsif: 'https://spec.dsif.dev/ns#',
      }),
      '@type': 'PolicyDefinition',
      '@id': policyInput['@id'],
      policy: policyInput.policy,
    };

    const response = await this.fetchAuthn(policiesEndpoint, {
      method: 'POST',
      headers: this.headers,
      body: JSON.stringify(policyData),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `Failed to create policy: ${response.status} ${response.statusText} - ${errorText}`,
      );
    }

    // Construct created policy
    const createdPolicy: PolicyDefinition = {
      '@type': 'PolicyDefinition',
      '@id': policyInput['@id'],
      policy: policyInput.policy,
      createdAt: Date.now(),
    };

    // Cache the created policy (cast to Resource for compatibility)
    if (createdPolicy['@id']) {
      await this.cache.set(createdPolicy['@id'], createdPolicy as Resource);
    }

    this.subscriptions.notify([createdPolicy['@id']]);

    return createdPolicy;
  }

  /**
   * Update existing policy definition
   */
  async updatePolicy(
    policyId: string,
    policyInput: PolicyDefinitionInput,
  ): Promise<PolicyDefinition> {
    await this.ensureAuthenticated();

    const apiVersion = this.config.apiVersion || 'v3';
    const policiesEndpoint =
      this.config.policiesEndpoint ||
      this.config.catalogEndpoint.replace(
        '/catalog/request',
        apiVersion === 'v3' ? '/policydefinitions' : '/policydefinitions',
      );

    const policyData = {
      '@context': this.mergeContext({
        '@vocab': 'https://w3id.org/edc/v0.0.1/ns/',
        edc: 'https://w3id.org/edc/v0.0.1/ns/',
        odrl: 'http://www.w3.org/ns/odrl/2/',
        dsif: 'https://spec.dsif.dev/ns#',
      }),
      '@type': 'PolicyDefinition',
      '@id': policyInput['@id'],
      policy: policyInput.policy,
    };

    const response = await this.fetchAuthn(`${policiesEndpoint}/${policyId}`, {
      method: 'PUT',
      headers: this.headers,
      body: JSON.stringify(policyData),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `Failed to update policy: ${response.status} ${response.statusText} - ${errorText}`,
      );
    }

    // Construct updated policy
    const updatedPolicy: PolicyDefinition = {
      '@type': 'PolicyDefinition',
      '@id': policyInput['@id'],
      policy: policyInput.policy,
      createdAt: Date.now(),
    };

    // Update cache (cast to Resource for compatibility)
    await this.cache.set(policyId, updatedPolicy as Resource);

    this.subscriptions.notify([policyId]);

    return updatedPolicy;
  }

  /**
   * Delete policy definition
   */
  async deletePolicy(policyId: string): Promise<boolean> {
    await this.ensureAuthenticated();

    const apiVersion = this.config.apiVersion || 'v3';
    const policiesEndpoint =
      this.config.policiesEndpoint ||
      this.config.catalogEndpoint.replace(
        '/catalog/request',
        apiVersion === 'v3' ? '/policydefinitions' : '/policydefinitions',
      );

    const response = await this.fetchAuthn(`${policiesEndpoint}/${policyId}`, {
      method: 'DELETE',
      headers: this.headers,
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `Failed to delete policy: ${response.status} ${response.statusText} - ${errorText}`,
      );
    }

    // Remove from cache
    await this.cache.delete(policyId);
    this.subscriptions.notify([policyId]);

    return true;
  }

  // =================== CONTRACT DEFINITIONS MANAGEMENT METHODS ===================

  /**
   * Get all contract definitions (alias for existing method)
   */
  async getAllContractDefinitions(
    querySpec?: any,
  ): Promise<ContractDefinition[]> {
    return this.getContractDefinitions(querySpec);
  }

  /**
   * Get single contract definition by ID
   */
  async getContractDefinition(
    contractId: string,
  ): Promise<ContractDefinition | null> {
    await this.ensureAuthenticated();

    const apiVersion = this.config.apiVersion || 'v3';
    const contractDefsEndpoint =
      this.config.contractDefinitionsEndpoint ||
      this.config.catalogEndpoint.replace(
        '/catalog/request',
        apiVersion === 'v3' ? '/contractdefinitions' : '/contractdefinitions',
      );

    const response = await this.fetchAuthn(
      `${contractDefsEndpoint}/${contractId}`,
      {
        method: 'GET',
        headers: this.headers,
      },
    );

    if (!response.ok) {
      if (response.status === 404) {
        return null;
      }
      throw new Error(
        `Failed to get contract definition: ${response.status} ${response.statusText}`,
      );
    }

    const contract: ContractDefinition = await response.json();

    // Cache the contract definition (cast to Resource for compatibility)
    if (contract['@id']) {
      await this.cache.set(contract['@id'], contract as Resource);
    }

    return contract;
  }

  /**
   * Create new contract definition
   */
  async createContractDefinition(
    contractInput: ContractDefinitionInput,
  ): Promise<ContractDefinition> {
    await this.ensureAuthenticated();

    const apiVersion = this.config.apiVersion || 'v3';
    const contractDefsEndpoint =
      this.config.contractDefinitionsEndpoint ||
      this.config.catalogEndpoint.replace(
        '/catalog/request',
        apiVersion === 'v3' ? '/contractdefinitions' : '/contractdefinitions',
      );

    const contractData = {
      '@context': this.mergeContext({
        '@vocab': 'https://w3id.org/edc/v0.0.1/ns/',
        edc: 'https://w3id.org/edc/v0.0.1/ns/',
      }),
      '@type': 'ContractDefinition',
      '@id': contractInput['@id'],
      accessPolicyId: contractInput.accessPolicyId,
      contractPolicyId: contractInput.contractPolicyId,
      assetsSelector: contractInput.assetsSelector || [],
    };

    const response = await this.fetchAuthn(contractDefsEndpoint, {
      method: 'POST',
      headers: this.headers,
      body: JSON.stringify(contractData),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `Failed to create contract definition: ${response.status} ${response.statusText} - ${errorText}`,
      );
    }

    // Construct created contract definition
    const createdContract: ContractDefinition = {
      '@type': 'ContractDefinition',
      '@id': contractInput['@id'],
      accessPolicyId: contractInput.accessPolicyId,
      contractPolicyId: contractInput.contractPolicyId,
      assetsSelector: contractInput.assetsSelector,
      createdAt: Date.now(),
    };

    // Cache the created contract definition (cast to Resource for compatibility)
    if (createdContract['@id']) {
      await this.cache.set(createdContract['@id'], createdContract as Resource);
    }

    this.subscriptions.notify([createdContract['@id']]);

    return createdContract;
  }

  /**
   * Update existing contract definition
   */
  async updateContractDefinition(
    contractId: string,
    contractInput: ContractDefinitionInput,
  ): Promise<ContractDefinition> {
    await this.ensureAuthenticated();

    const apiVersion = this.config.apiVersion || 'v3';
    const contractDefsEndpoint =
      this.config.contractDefinitionsEndpoint ||
      this.config.catalogEndpoint.replace(
        '/catalog/request',
        apiVersion === 'v3' ? '/contractdefinitions' : '/contractdefinitions',
      );

    const contractData = {
      '@context': this.mergeContext({
        '@vocab': 'https://w3id.org/edc/v0.0.1/ns/',
        edc: 'https://w3id.org/edc/v0.0.1/ns/',
      }),
      '@type': 'ContractDefinition',
      '@id': contractInput['@id'],
      accessPolicyId: contractInput.accessPolicyId,
      contractPolicyId: contractInput.contractPolicyId,
      assetsSelector: contractInput.assetsSelector || [],
    };

    const response = await this.fetchAuthn(
      `${contractDefsEndpoint}/${contractId}`,
      {
        method: 'PUT',
        headers: this.headers,
        body: JSON.stringify(contractData),
      },
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `Failed to update contract definition: ${response.status} ${response.statusText} - ${errorText}`,
      );
    }

    // Construct updated contract definition
    const updatedContract: ContractDefinition = {
      '@type': 'ContractDefinition',
      '@id': contractInput['@id'],
      accessPolicyId: contractInput.accessPolicyId,
      contractPolicyId: contractInput.contractPolicyId,
      assetsSelector: contractInput.assetsSelector,
      createdAt: Date.now(),
    };

    // Update cache (cast to Resource for compatibility)
    await this.cache.set(contractId, updatedContract as Resource);

    this.subscriptions.notify([contractId]);

    return updatedContract;
  }

  /**
   * Delete contract definition
   */
  async deleteContractDefinition(contractId: string): Promise<boolean> {
    await this.ensureAuthenticated();

    const apiVersion = this.config.apiVersion || 'v3';
    const contractDefsEndpoint =
      this.config.contractDefinitionsEndpoint ||
      this.config.catalogEndpoint.replace(
        '/catalog/request',
        apiVersion === 'v3' ? '/contractdefinitions' : '/contractdefinitions',
      );

    const response = await this.fetchAuthn(
      `${contractDefsEndpoint}/${contractId}`,
      {
        method: 'DELETE',
        headers: this.headers,
      },
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(
        `Failed to delete contract definition: ${response.status} ${response.statusText} - ${errorText}`,
      );
    }

    // Remove from cache
    await this.cache.delete(contractId);
    this.subscriptions.notify([contractId]);

    return true;
  }

  async fetchAuthn(iri: string, options: any): Promise<Response> {
    await this.ensureAuthenticated();
    const mergedHeaders = { ...this.headers, ...options.headers };

    // Use plain fetch when we have our own Bearer token (from linkedProviderId,
    // localKeycloakConfig, or bearerTokenProxyEndpoint) to avoid sib-auth's authenticated
    // fetch overwriting our Authorization header with the governance OIDC token.
    const usePlainFetch =
      !!this.config.linkedProviderId ||
      !!this.config.bearerTokenProxyEndpoint ||
      !!this.config.localKeycloakConfig;
    const fetchFn = usePlainFetch ? fetch.bind(globalThis) : this._fetch;

    console.debug(
      '[DSC] fetchAuthn:',
      iri,
      'headers:',
      Object.keys(mergedHeaders),
      'using plain fetch?',
      usePlainFetch,
    );
    return fetchFn(iri, {
      ...options,
      headers: mergedHeaders,
      mode: 'cors',
    });
  }

  // Standard IStore methods (simplified implementations)
  async post(
    _resource: object,
    _id: string,
    _skipFetch?: boolean,
  ): Promise<string | null> {
    await Promise.resolve();
    throw new Error('POST not implemented for DataspaceConnectorStore');
  }

  async put(
    _resource: object,
    _id: string,
    _skipFetch?: boolean,
  ): Promise<string | null> {
    await Promise.resolve();
    throw new Error('PUT not implemented for DataspaceConnectorStore');
  }

  async patch(
    _resource: object,
    _id: string,
    _skipFetch?: boolean,
  ): Promise<string | null> {
    await Promise.resolve();
    throw new Error('PATCH not implemented for DataspaceConnectorStore');
  }

  delete(
    _id: string,
    _context?: JSONLDContextParser.JsonLdContextNormalized | null,
  ): any {
    throw new Error('DELETE not implemented for DataspaceConnectorStore');
  }

  async clearCache(id: string): Promise<void> {
    await this.cache.delete(id);
  }

  async cacheResource(key: string, resourceProxy: any): Promise<void> {
    await this.cache.set(key, resourceProxy);
    this.subscriptions.notify([key]);
  }

  _getLanguage(): string {
    return platform.storage.getItem('language') || 'en';
  }

  selectLanguage(selectedLanguageCode: string): void {
    platform.storage.setItem('language', selectedLanguageCode);
  }

  subscribeResourceTo(_resourceId: string, _nestedResourceId: string): void {
    // Not applicable for dataspace connector
  }

  getExpandedPredicate(
    property: string,
    _context: JSONLDContextParser.JsonLdContextNormalized | null,
  ): string | null {
    // Simplified implementation - would need full JSON-LD context processing
    return property;
  }
}

// Adapter for factory registration
export class DataspaceConnectorStoreAdapter {
  private constructor() {}

  public static getStoreInstance(cfg?: StoreConfig): IStore<any> {
    if (!cfg) {
      throw new Error('DataspaceConnectorStore configuration is required');
    }
    const dspConfig = cfg as DataspaceConnectorConfig;
    console.log(
      '🏭 [DataspaceConnectorStoreAdapter.getStoreInstance] Creating new store with config:',
      {
        endpoint: dspConfig.endpoint,
        catalogEndpoint: dspConfig.catalogEndpoint,
        negotiationEndpoint: dspConfig.contractNegotiationEndpoint,
      },
    );
    // Always create a new instance to support multiple stores with different configs
    const newStore = new DataspaceConnectorStore(dspConfig);
    console.log(
      '✅ [DataspaceConnectorStoreAdapter.getStoreInstance] Created store:',
      {
        storeType: typeof newStore,
        configEndpoint: (newStore as any).config?.endpoint,
      },
    );
    return newStore;
  }
}
