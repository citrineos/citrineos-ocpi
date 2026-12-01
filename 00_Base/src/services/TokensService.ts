// SPDX-FileCopyrightText: 2025 Contributors to the CitrineOS Project
//
// SPDX-License-Identifier: Apache-2.0

import { Service } from 'typedi';
import { OcpiLogger } from '../util/OcpiLogger.js';
import type { SingleTokenRequest, TokenDTO } from '../model/DTO/TokenDTO.js';
import { TokenType } from '../model/TokenType.js';
import {
  CREATE_AUTHORIZATION_MUTATION,
  GET_AUTHORIZATION_BY_TOKEN,
  GET_AUTHORIZATIONS_PAGINATED,
  GET_CHARGING_STATION_BY_ID_QUERY,
  GET_GROUP_AUTHORIZATION,
  GET_TENANT_PARTNER_BY_ID,
  OcpiGraphqlClient,
  READ_AUTHORIZATION,
  UPDATE_TOKEN_MUTATION,
  GET_TENANT_PARTNER_BY_OUR_AND_PARTNER_IDENTITY,
  GET_REAL_TIME_TOKEN_AUTH_TENANT_PARTNERS,
  GET_AUTHORIZATION_OWNER,
} from '../graphql/index.js';
import { TokensMapper } from '../mapper/index.js';

import type {
  AuthorizationDto,
  ChargingStationDto,
  Endpoint,
  PartnerProfile,
  TenantDto,
} from '@zetra/citrineos-base';
import { AuthorizationStatusEnum, IdTokenEnum } from '@zetra/citrineos-base';
import type {
  Authorizations_Paginated_Bool_Exp,
  Authorizations_Set_Input,
  CreateAuthorizationMutationResult,
  CreateAuthorizationMutationVariables,
  GetAuthorizationByTokenQueryResult,
  GetAuthorizationByTokenQueryVariables,
  GetAuthorizationsPaginatedQueryResult,
  GetAuthorizationsPaginatedQueryVariables,
  GetChargingStationByIdQueryResult,
  GetChargingStationByIdQueryVariables,
  GetGroupAuthorizationQueryResult,
  GetGroupAuthorizationQueryVariables,
  GetTenantPartnerByIdQueryResult,
  GetTenantPartnerByIdQueryVariables,
  ReadAuthorizationsQueryResult,
  ReadAuthorizationsQueryVariables,
  UpdateAuthorizationMutationResult,
  UpdateAuthorizationMutationVariables,
  GetTenantPartnerByCpoClientAndModuleIdQueryResult,
  GetTenantPartnerByCpoClientAndModuleIdQueryVariables,
  GetRealTimeTokenAuthTenantPartnersQueryResult,
  GetRealTimeTokenAuthTenantPartnersQueryVariables,
  GetAuthorizationOwnerQueryResult,
  GetAuthorizationOwnerQueryVariables,
} from '../graphql/operations.js';
import { UnknownTokenException } from '../exception/UnknownTokenException.js';
import type { AdditionalInfoType } from '@zetra/citrineos-base/dist/ocpp/model/2.0.1/index.js';
import { MissingParamException } from '../exception/MissingParamException.js';
import type {
  RealTimeAuthorizationRequestBody,
  RealTimeAuthorizationResponse,
} from '@zetra/citrineos-util';
import { TokensClientApi } from '../trigger/TokensClientApi.js';
import { InvalidParamException } from '../exception/InvalidParamException.js';
import type { LocationReferences } from '../model/LocationReferences.js';
import { UID_FORMAT } from '../model/DTO/EvseDTO.js';
import { OWN_LOCATION_OCPI_ID } from '../model/DTO/LocationDTO.js';
import { OcpiResponseStatusCode } from '../model/OcpiResponse.js';
import { DEFAULT_LIMIT, DEFAULT_OFFSET } from '../model/PaginatedResponse.js';
import { PaginatedParams } from '../controllers/param/PaginatedParams.js';
import { AuthorizationInfoAllowed } from '../model/AuthorizationInfoAllowed.js';
import type {
  AuthorizationInfo,
  AuthorizationInfoResponse,
} from '../model/AuthorizationInfo.js';
import { EndpointIdentifier } from '../model/EndpointIdentifier.js';
import { Role } from '../model/Role.js';
import type { Tenant, TenantPartner } from '@zetra/citrineos-data';
import type {
  PushFailure,
  PushPartnerTokensBody,
  PushSummary,
} from '../model/DTO/PushPartnerModulesBody.js';
import { OcpiEmptyResponseSchema } from '../model/OcpiEmptyResponse.js';
import { HttpMethod } from '@zetra/citrineos-base';
import { WhitelistType } from '../model/WhitelistType.js';
import { AuthMethod } from '../model/AuthMethod.js';
import { UnsuccessfulRequestException } from '../exception/UnsuccessfulRequestException.js';

function extractFailureReason(err: unknown): {
  statusCode?: number;
  statusMessage?: string;
  reason: string;
} {
  if (err instanceof UnsuccessfulRequestException) {
    const result = err.iRestResponse?.result as
      | { status_code?: number; status_message?: string }
      | undefined;
    if (result?.status_message) {
      return {
        statusCode: result.status_code,
        statusMessage: result.status_message,
        reason: result.status_message,
      };
    }
  }
  return { reason: err instanceof Error ? err.message : String(err) };
}
export type UpsertTokenOptions = {
  cacheExpiryDateTime?: Date;
  ocpiAuthMethod?: AuthMethod;
  ocpiAuthReference?: string;
};

import { getRoamingPartner } from '../util/helpers.js';
import type { TenantPartnerDto } from '@zetra/citrineos-base';

// Below core's 15 s call timeout.
const REAL_TIME_AUTH_PARTNER_TIMEOUT_MS = 10_000;

const ALLOWED_PRIORITY: string[] = [
  AuthorizationInfoAllowed.Allowed,
  AuthorizationInfoAllowed.Blocked,
  AuthorizationInfoAllowed.Expired,
  AuthorizationInfoAllowed.NoCredit,
  AuthorizationInfoAllowed.NotAllowed,
];

type RealTimeAuthTenantPartner = NonNullable<
  GetTenantPartnerByIdQueryResult['TenantPartners_by_pk']
>;

interface RealTimeAuthorizationAnswer {
  tenantPartner: RealTimeAuthTenantPartner;
  postTokenResult: AuthorizationInfoResponse;
}

const hasRole = (tenantPartner: RealTimeAuthTenantPartner, role: Role) =>
  (
    tenantPartner.partnerProfileOCPI as PartnerProfile | null | undefined
  )?.roles?.some((credentialRole) => credentialRole.role === role) ?? false;

const isRealTimeTokenAuthPartner = (
  tenantPartner: RealTimeAuthTenantPartner,
): boolean =>
  (hasRole(tenantPartner, Role.EMSP) || hasRole(tenantPartner, Role.HUB)) &&
  ((
    tenantPartner.partnerProfileOCPI as PartnerProfile | null | undefined
  )?.endpoints?.some(
    (endpoint: Endpoint) =>
      endpoint.identifier === EndpointIdentifier.TOKENS_SENDER,
  ) ??
    false);

const allowedRank = (answer: RealTimeAuthorizationAnswer): number => {
  const rank = ALLOWED_PRIORITY.indexOf(
    answer.postTokenResult.data?.allowed ?? '',
  );
  return rank === -1 ? ALLOWED_PRIORITY.length : rank;
};

// Allowed wins, then the most specific refusal; a direct eMSP beats a hub on ties.
const selectRealTimeAuthorizationAnswer = (
  answers: RealTimeAuthorizationAnswer[],
): RealTimeAuthorizationAnswer | undefined =>
  answers
    .filter((answer) => answer.postTokenResult.data?.allowed)
    .sort(
      (a, b) =>
        allowedRank(a) - allowedRank(b) ||
        Number(hasRole(b.tenantPartner, Role.EMSP)) -
          Number(hasRole(a.tenantPartner, Role.EMSP)),
    )[0];

const toRealTimeAuthorizationResponse = (
  postTokenResult: AuthorizationInfoResponse,
): RealTimeAuthorizationResponse => ({
  timestamp: postTokenResult.timestamp.toISOString(),
  data: {
    allowed: postTokenResult.data!.allowed,
    reason: postTokenResult.data!.info?.text,
  },
});

const withTimeout = <T>(promise: Promise<T>, timeoutMs: number): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`timed out after ${timeoutMs} ms`)),
      timeoutMs,
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

@Service()
export class TokensService {
  constructor(
    private readonly logger: OcpiLogger,
    private readonly ocpiGraphqlClient: OcpiGraphqlClient,
    private readonly tokensClientApi: TokensClientApi,
  ) {}

  async getToken(
    tokenRequest: SingleTokenRequest,
  ): Promise<TokenDTO | undefined> {
    const variables = {
      idToken: tokenRequest.uid,
      type: TokensMapper.mapOcpiTokenTypeToOcppIdTokenType(
        tokenRequest?.type ?? TokenType.RFID,
      ),
      countryCode: tokenRequest.country_code,
      partyId: tokenRequest.party_id,
    };
    const result = await this.ocpiGraphqlClient.request<
      ReadAuthorizationsQueryResult,
      ReadAuthorizationsQueryVariables
    >(READ_AUTHORIZATION, variables);

    if (!result.Authorizations || result.Authorizations.length === 0) {
      return undefined;
    }

    if (result.Authorizations.length > 1) {
      this.logger.warn(
        `Multiple authorizations found for token uid ${tokenRequest.uid}, type ${tokenRequest.type}, country code ${tokenRequest.country_code}, and party id ${tokenRequest.party_id}. Returning the first one. All entries: ${JSON.stringify(result.Authorizations)}`,
      );
    }
    return TokensMapper.toDto(result.Authorizations[0] as AuthorizationDto);
  }

  private async upsertTokenInternal(
    token: TokenDTO,
    tenantId: number,
    tenantPartnerId: number,
    roamingPartnerId?: number,
    options?: UpsertTokenOptions,
  ): Promise<AuthorizationDto> {
    const authorization =
      TokensMapper.mapOcpiTokenToPartialOcppAuthorization(token);

    const existingAuth = await this.ocpiGraphqlClient.request<
      GetAuthorizationByTokenQueryResult,
      GetAuthorizationByTokenQueryVariables
    >(GET_AUTHORIZATION_BY_TOKEN, {
      idToken: authorization.idToken!,
      idTokenType: authorization.idTokenType!,
      tenantPartnerId,
    });

    const cacheExpiryDateTime = options?.cacheExpiryDateTime?.toISOString();
    const ocpiAuthMethod = options?.ocpiAuthMethod;
    const ocpiAuthReference = options?.ocpiAuthReference;

    let groupAuthorizationId: number | undefined;
    if (token.group_id) {
      groupAuthorizationId = await this.handleGroupAuthorization(
        token.group_id,
        tenantId,
        tenantPartnerId,
      );
    }

    if (existingAuth.Authorizations.length > 0) {
      const result = await this.ocpiGraphqlClient.request<
        UpdateAuthorizationMutationResult,
        UpdateAuthorizationMutationVariables
      >(UPDATE_TOKEN_MUTATION, {
        idToken: authorization.idToken!,
        type: authorization.idTokenType!,
        tenantPartnerId,
        set: {
          additionalInfo: authorization.additionalInfo,
          status: authorization.status!,
          language1: authorization.language1,
          groupAuthorizationId,
          ...(roamingPartnerId != null && { roamingPartnerId }),
          ...(authorization.realTimeAuth != null && {
            realTimeAuth: authorization.realTimeAuth,
          }),
          ...(cacheExpiryDateTime != null && { cacheExpiryDateTime }),
          ...(ocpiAuthMethod != null && { ocpiAuthMethod }),
          ...(ocpiAuthReference != null && { ocpiAuthReference }),
          updatedAt: token.last_updated,
        },
      });

      const row = result.update_Authorizations?.returning[0];
      if (!row) {
        throw new Error(
          `Failed to update authorization for token ${authorization.idToken}`,
        );
      }
      return row as AuthorizationDto;
    }

    const timestamp = token.last_updated;
    const result = await this.ocpiGraphqlClient.request<
      CreateAuthorizationMutationResult,
      CreateAuthorizationMutationVariables
    >(CREATE_AUTHORIZATION_MUTATION, {
      tenantId,
      tenantPartnerId,
      roamingPartnerId,
      idToken: authorization.idToken!,
      idTokenType: authorization.idTokenType!,
      additionalInfo: authorization.additionalInfo,
      status: authorization.status!,
      language1: authorization.language1,
      ...(roamingPartnerId != null && { roamingPartnerId }),
      groupAuthorizationId,
      ...(authorization.realTimeAuth != null && {
        realTimeAuth: authorization.realTimeAuth,
      }),
      ...(cacheExpiryDateTime != null && { cacheExpiryDateTime }),
      ...(ocpiAuthMethod != null && { ocpiAuthMethod }),
      ...(ocpiAuthReference != null && { ocpiAuthReference }),
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    const row = result.insert_Authorizations_one;
    if (!row) {
      throw new Error(
        `Failed to create authorization for token ${authorization.idToken}`,
      );
    }
    return row as AuthorizationDto;
  }

  async upsertToken(
    token: TokenDTO,
    tenantId: number,
    tenantPartnerId: number,
    options?: UpsertTokenOptions,
  ): Promise<TokenDTO> {
    const authorization = await this.upsertTokenInternal(
      token,
      tenantId,
      tenantPartnerId,
      undefined,
      options,
    );
    return TokensMapper.toDto(authorization);
  }
  async persistRoamingAuthorization(
    token: TokenDTO,
    tenantId: number,
    tenantPartnerId: number,
    roamingPartnerId?: number,
    options?: UpsertTokenOptions,
  ): Promise<void> {
    await this.upsertTokenInternal(
      token,
      tenantId,
      tenantPartnerId,
      roamingPartnerId,
      options,
    );
  }

  async patchToken(
    tokenUid: string,
    type: TokenType,
    token: Partial<TokenDTO>,
    tenantId: number,
    tenantPartnerId: number,
  ): Promise<TokenDTO> {
    if (!token.last_updated)
      throw new MissingParamException(
        `Tokens PATCH must contain last_updated.`,
      );
    const idTokenType = TokensMapper.mapOcpiTokenTypeToOcppIdTokenType(type);
    const authorization =
      TokensMapper.mapOcpiTokenToPartialOcppAuthorization(token);

    const existingAuth = await this.ocpiGraphqlClient.request<
      GetAuthorizationByTokenQueryResult,
      GetAuthorizationByTokenQueryVariables
    >(GET_AUTHORIZATION_BY_TOKEN, {
      idToken: tokenUid,
      idTokenType,
      tenantPartnerId,
    });

    if (existingAuth.Authorizations.length < 1) {
      throw new UnknownTokenException(`Unknown token ${tokenUid}:${type}`);
    }
    const set: Authorizations_Set_Input = {
      updatedAt: token.last_updated,
    };
    if (authorization.additionalInfo) {
      if (existingAuth.Authorizations[0].additionalInfo) {
        set.additionalInfo = this.mergeAdditionalInfo(
          authorization.additionalInfo,
          existingAuth.Authorizations[0].additionalInfo,
        );
      } else {
        set.additionalInfo = authorization.additionalInfo;
      }
    }
    if (authorization.status) set.status = authorization.status;
    if (authorization.language1) set.language1 = authorization.language1;
    if (token.group_id) {
      set.groupAuthorizationId = await this.handleGroupAuthorization(
        token.group_id,
        tenantId,
        tenantPartnerId,
      );
    }
    if (authorization.realTimeAuth !== undefined)
      set.realTimeAuth = authorization.realTimeAuth;

    const updateVariables = {
      idToken: tokenUid,
      type: idTokenType,
      tenantPartnerId,
      set,
    };
    const result = await this.ocpiGraphqlClient.request<
      UpdateAuthorizationMutationResult,
      UpdateAuthorizationMutationVariables
    >(UPDATE_TOKEN_MUTATION, updateVariables);
    return TokensMapper.toDto(
      result.update_Authorizations?.returning[0] as AuthorizationDto,
    );
  }

  async getTokensPaginated(
    tenant: TenantDto,
    paginatedParams?: PaginatedParams,
  ): Promise<{ data: TokenDTO[]; count: number }> {
    const limit = paginatedParams?.limit ?? DEFAULT_LIMIT;
    const offset = paginatedParams?.offset ?? DEFAULT_OFFSET;
    const where: Authorizations_Paginated_Bool_Exp = {
      tenants: {
        tenant: {
          countryCode: { _eq: tenant?.countryCode },
          partyId: { _eq: tenant?.partyId },
        },
      },
      tenantPartnerId: { _is_null: true },
      idTokenType: { _eq: IdTokenEnum.ISO14443 },
      _or: [
        { disableOCPI: { _is_null: true } },
        { disableOCPI: { _eq: false } },
      ],
    };
    const dateFilters: any = {};
    if (paginatedParams?.dateFrom)
      dateFilters._gte = paginatedParams.dateFrom.toISOString();
    if (paginatedParams?.dateTo)
      dateFilters._lte = paginatedParams.dateTo.toISOString();
    if (Object.keys(dateFilters).length > 0) {
      where.updatedAt = dateFilters;
    }
    const result = await this.ocpiGraphqlClient.request<
      GetAuthorizationsPaginatedQueryResult,
      GetAuthorizationsPaginatedQueryVariables
    >(GET_AUTHORIZATIONS_PAGINATED, { limit, offset, where });
    const mappedTokens: TokenDTO[] = [];
    for (const auth of result.Authorizations) {
      try {
        mappedTokens.push(
          TokensMapper.toDtoSender(auth as AuthorizationDto, tenant),
        );
      } catch (e) {
        this.logger.warn(
          `Skipping authorization ${auth.id} during paginated listing: ${e}`,
        );
      }
    }
    return {
      data: mappedTokens,
      count: mappedTokens.length,
    };
  }

  async authorizeToken(
    tokenUid: string,
    type: TokenType,
    tenantPartnerId: number,
    locationReferences?: LocationReferences,
  ): Promise<AuthorizationInfo> {
    const idTokenType = TokensMapper.mapOcpiTokenTypeToOcppIdTokenType(type);
    const existingAuth = await this.ocpiGraphqlClient.request<
      GetAuthorizationByTokenQueryResult,
      GetAuthorizationByTokenQueryVariables
    >(GET_AUTHORIZATION_BY_TOKEN, {
      idToken: tokenUid,
      idTokenType,
      tenantPartnerId,
    });

    if (existingAuth.Authorizations.length === 0) {
      throw new UnknownTokenException(`Unknown Token ${tokenUid}`);
    }

    const authorization = existingAuth.Authorizations[0];
    const tokenDto = TokensMapper.toDto(authorization as AuthorizationDto);

    let allowed: AuthorizationInfoAllowed;
    if (authorization.status === AuthorizationStatusEnum.Accepted) {
      allowed = AuthorizationInfoAllowed.Allowed;
    } else if (authorization.status === AuthorizationStatusEnum.Blocked) {
      allowed = AuthorizationInfoAllowed.Blocked;
    } else if (authorization.status === AuthorizationStatusEnum.Expired) {
      allowed = AuthorizationInfoAllowed.Expired;
    } else if (authorization.status === AuthorizationStatusEnum.NoCredit) {
      allowed = AuthorizationInfoAllowed.NoCredit;
    } else {
      allowed = AuthorizationInfoAllowed.NotAllowed;
    }

    const authorizationInfo: AuthorizationInfo = {
      allowed,
      token: tokenDto,
      authorization_reference: `auth-${tokenUid}-${Date.now()}`,
    };

    if (locationReferences) {
      authorizationInfo.location = locationReferences;
    }

    return authorizationInfo;
  }

  async realTimeAuthorization(
    // Core prod typings do not have tenantId yet
    realTimeAuthRequest: RealTimeAuthorizationRequestBody & {
      tenantId?: number;
    },
  ): Promise<RealTimeAuthorizationResponse> {
    if (realTimeAuthRequest.tenantPartnerId != null) {
      const tenantPartner = await this.getTenantPartnerById(
        realTimeAuthRequest.tenantPartnerId,
      );
      const locationReferences = await this.getLocationReferences(
        realTimeAuthRequest.locationId,
        realTimeAuthRequest.stationId,
      );
      const postTokenResult = await this.postRealTimeAuthorization(
        tenantPartner,
        realTimeAuthRequest,
        locationReferences,
      );
      await this.persistRealTimeAuthorization(tenantPartner, postTokenResult);
      return toRealTimeAuthorizationResponse(postTokenResult);
    }
    if (realTimeAuthRequest.tenantId == null) {
      throw new InvalidParamException(
        'tenantPartnerId or tenantId is required',
      );
    }
    return this.realTimeAuthorizationWithAllPartners(
      realTimeAuthRequest,
      realTimeAuthRequest.tenantId,
    );
  }

  private async realTimeAuthorizationWithAllPartners(
    realTimeAuthRequest: RealTimeAuthorizationRequestBody,
    tenantId: number,
  ): Promise<RealTimeAuthorizationResponse> {
    const partnersResponse = await this.ocpiGraphqlClient.request<
      GetRealTimeTokenAuthTenantPartnersQueryResult,
      GetRealTimeTokenAuthTenantPartnersQueryVariables
    >(GET_REAL_TIME_TOKEN_AUTH_TENANT_PARTNERS, { tenantId });
    const tenantPartners = partnersResponse.TenantPartners.filter(
      isRealTimeTokenAuthPartner,
    );
    if (tenantPartners.length === 0) {
      throw new UnknownTokenException(
        `No real-time auth partner for tenant ${tenantId}`,
      );
    }

    const locationReferences = await this.getLocationReferences(
      realTimeAuthRequest.locationId,
      realTimeAuthRequest.stationId,
    );
    const results = await Promise.allSettled(
      tenantPartners.map((tenantPartner) =>
        withTimeout(
          this.postRealTimeAuthorization(
            tenantPartner,
            realTimeAuthRequest,
            locationReferences,
          ),
          REAL_TIME_AUTH_PARTNER_TIMEOUT_MS,
        ),
      ),
    );

    const answers: RealTimeAuthorizationAnswer[] = [];
    results.forEach((result, index) => {
      const tenantPartner = tenantPartners[index];
      if (result.status === 'fulfilled') {
        answers.push({ tenantPartner, postTokenResult: result.value });
      } else {
        this.logger.warn(
          `Real-time auth failed for ${tenantPartner.countryCode}_${tenantPartner.partyId}: ${result.reason}`,
        );
      }
    });
    this.logger.info(
      `Real-time auth answers for ${realTimeAuthRequest.idToken}: ${answers.map((answer) => `${answer.tenantPartner.countryCode}_${answer.tenantPartner.partyId}=${answer.postTokenResult.data?.allowed}`).join(', ')}`,
    );

    const selected = selectRealTimeAuthorizationAnswer(answers);
    if (!selected) {
      throw new InvalidParamException(
        `Failed to authorize token ${realTimeAuthRequest.idToken}`,
      );
    }
    // Cache only the selected answer.
    await this.persistRealTimeAuthorization(
      selected.tenantPartner,
      selected.postTokenResult,
    );
    return toRealTimeAuthorizationResponse(selected.postTokenResult);
  }

  private async getTenantPartnerById(
    tenantPartnerId: number,
  ): Promise<RealTimeAuthTenantPartner> {
    const tenantPartnerResponse = await this.ocpiGraphqlClient.request<
      GetTenantPartnerByIdQueryResult,
      GetTenantPartnerByIdQueryVariables
    >(GET_TENANT_PARTNER_BY_ID, { id: tenantPartnerId });
    if (!tenantPartnerResponse.TenantPartners_by_pk) {
      throw new InvalidParamException(
        `Unknown tenant partner ${tenantPartnerId}`,
      );
    }
    return tenantPartnerResponse.TenantPartners_by_pk;
  }

  private async getLocationReferences(
    locationId: string | undefined,
    stationId: string | undefined,
  ): Promise<LocationReferences | undefined> {
    if (!locationId || !stationId) {
      return undefined;
    }
    const chargingStationResponse = await this.ocpiGraphqlClient.request<
      GetChargingStationByIdQueryResult,
      GetChargingStationByIdQueryVariables
    >(GET_CHARGING_STATION_BY_ID_QUERY, { id: stationId });
    if (
      !chargingStationResponse.ChargingStations[0] ||
      locationId !==
        chargingStationResponse.ChargingStations[0].locationId?.toString()
    ) {
      throw new InvalidParamException(
        `Unknown charging station ${stationId} at location ${locationId}`,
      );
    }
    const chargingStation = chargingStationResponse.ChargingStations[0];
    return {
      location_id: OWN_LOCATION_OCPI_ID({
        id: chargingStation.locationId,
        ocpiId: chargingStation.location?.ocpiId,
      }),
      evse_uids: chargingStation.evses!.map((evse) =>
        UID_FORMAT(chargingStation.id, evse.evseTypeId!),
      ),
    };
  }

  private async postRealTimeAuthorization(
    tenantPartner: RealTimeAuthTenantPartner,
    realTimeAuthRequest: RealTimeAuthorizationRequestBody,
    locationReferences: LocationReferences | undefined,
  ): Promise<AuthorizationInfoResponse> {
    this.logger.info('getting real time auth response');
    const postTokenResult = await this.tokensClientApi.postToken(
      tenantPartner.tenant.countryCode!,
      tenantPartner.tenant.partyId!,
      tenantPartner.countryCode!,
      tenantPartner.partyId!,
      tenantPartner.partnerProfileOCPI!,
      realTimeAuthRequest.idToken,
      TokensMapper.mapOcppIdTokenTypeToOcpiTokenType(
        realTimeAuthRequest.idTokenType,
      ),
      locationReferences,
      tenantPartner.awsSecretCertificateArn,
    );
    this.logger.debug(`Real Time Auth response`, postTokenResult.data?.allowed);

    if (
      postTokenResult.status_code !== OcpiResponseStatusCode.GenericSuccessCode
    ) {
      throw new InvalidParamException(
        `Failed to authorize token ${realTimeAuthRequest.idToken}`,
      );
    }
    return postTokenResult;
  }

  private async persistRealTimeAuthorization(
    tenantPartner: RealTimeAuthTenantPartner,
    postTokenResult: AuthorizationInfoResponse,
  ): Promise<void> {
    if (
      postTokenResult.data!.token &&
      tenantPartner.tenant.id &&
      tenantPartner.id
    ) {
      const roamingToken = {
        ...postTokenResult.data!.token,
        whitelist: WhitelistType.NEVER,
      };
      const { idToken, idTokenType } =
        TokensMapper.mapOcpiTokenToPartialOcppAuthorization(roamingToken);
      const ownerResponse = await this.ocpiGraphqlClient.request<
        GetAuthorizationOwnerQueryResult,
        GetAuthorizationOwnerQueryVariables
      >(GET_AUTHORIZATION_OWNER, { idToken: idToken!, type: idTokenType! });
      const owner = ownerResponse.Authorizations[0];
      // Token is unique across partners; moving it between partners is out of scope.
      if (owner && owner.tenantPartnerId !== tenantPartner.id) {
        this.logger.warn(
          `Not caching token ${idToken}: already owned by tenant partner ${owner.tenantPartnerId}`,
        );
        return;
      }
      const cacheExpiryDateTime = new Date(Date.now() + 5 * 60 * 1000); // 5 min
      const roamingPartner = getRoamingPartner(
        tenantPartner as TenantPartnerDto,
        roamingToken.country_code,
        roamingToken.party_id,
      );

      await this.persistRoamingAuthorization(
        roamingToken,
        tenantPartner.tenant.id,
        tenantPartner.id,
        roamingPartner?.id,
        {
          cacheExpiryDateTime,
          ocpiAuthMethod: AuthMethod.AUTH_REQUEST,
          ocpiAuthReference:
            postTokenResult.data?.authorization_reference ?? undefined,
        },
      );
    }
  }

  private async handleGroupAuthorization(
    groupId: string,
    tenantId: number,
    tenantPartnerId: number,
  ): Promise<number> {
    // Check if group authorization already exists
    const existingGroupAuth = await this.ocpiGraphqlClient.request<
      GetGroupAuthorizationQueryResult,
      GetGroupAuthorizationQueryVariables
    >(GET_GROUP_AUTHORIZATION, {
      groupId,
      tenantPartnerId,
    });

    if (existingGroupAuth.Authorizations.length > 0) {
      return existingGroupAuth.Authorizations[0].id;
    }

    // Create new group authorization
    const timestamp = new Date().toISOString();
    const groupAuthResult = await this.ocpiGraphqlClient.request<
      CreateAuthorizationMutationResult,
      CreateAuthorizationMutationVariables
    >(CREATE_AUTHORIZATION_MUTATION, {
      tenantId,
      tenantPartnerId,
      idToken: groupId,
      idTokenType: IdTokenEnum.Central,
      additionalInfo: undefined,
      status: AuthorizationStatusEnum.Invalid,
      language1: undefined,
      groupAuthorizationId: undefined,
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    return groupAuthResult.insert_Authorizations_one!.id;
  }

  private mergeAdditionalInfo(
    newPartialAdditionalInfo: [AdditionalInfoType, ...AdditionalInfoType[]],
    oldCompleteAdditionalInfo: [AdditionalInfoType, ...AdditionalInfoType[]],
  ): [AdditionalInfoType, ...AdditionalInfoType[]] {
    const mergedAdditionalInfo = oldCompleteAdditionalInfo.map((value) => {
      const updatedAdditionalInfo = newPartialAdditionalInfo.find(
        (updatedValue) => updatedValue.type === value.type,
      );
      if (updatedAdditionalInfo) {
        value.additionalIdToken = updatedAdditionalInfo.additionalIdToken;
      }
      return value;
    });
    return mergedAdditionalInfo as [
      AdditionalInfoType,
      ...AdditionalInfoType[],
    ];
  }

  async pushTokensToPartner(body: PushPartnerTokensBody): Promise<PushSummary> {
    const {
      ourCountryCode,
      ourPartyId,
      partnerCountryCode,
      partnerPartyId,
      offset,
      limit,
      date_from,
      date_to,
    } = body;
    const includeOcpiDisabled = body.includeOcpiDisabled === true;

    this.logger.info(
      'PushTokensToPartner',
      ourCountryCode,
      ourPartyId,
      partnerCountryCode,
      partnerPartyId,
    );

    const tenantPartner = await this.ocpiGraphqlClient.request<
      GetTenantPartnerByCpoClientAndModuleIdQueryResult,
      GetTenantPartnerByCpoClientAndModuleIdQueryVariables
    >(GET_TENANT_PARTNER_BY_OUR_AND_PARTNER_IDENTITY, {
      ourCountryCode: ourCountryCode,
      ourPartyId: ourPartyId,
      partnerCountryCode: partnerCountryCode,
      partnerPartyId: partnerPartyId,
    });

    const partnerRow = tenantPartner.TenantPartners[0];
    if (!partnerRow?.partnerProfileOCPI) {
      throw new Error('Tenant partner missing partnerProfileOCPI');
    }

    const endpoints = tenantPartner.TenantPartners[0].partnerProfileOCPI!
      .endpoints as Endpoint[];
    const url = endpoints.find(
      (e: Endpoint) => e.identifier === 'tokens_RECEIVER',
    )?.url;

    if (!url) {
      throw new Error('No Tokens URL found');
    }

    const where: Authorizations_Paginated_Bool_Exp = {
      tenantPartnerId: { _is_null: true },
      tenants: {
        tenant: {
          countryCode: { _eq: ourCountryCode },
          partyId: { _eq: ourPartyId },
        },
      },
      idTokenType: { _eq: IdTokenEnum.ISO14443 },
    };
    if (!includeOcpiDisabled) {
      where._or = [
        { disableOCPI: { _is_null: true } },
        { disableOCPI: { _eq: false } },
      ];
    }
    if (date_from || date_to) {
      where.updatedAt = {};
      if (date_from) where.updatedAt._gte = new Date(date_from).toISOString();
      if (date_to) where.updatedAt._lte = new Date(date_to).toISOString();
    }
    const partnerProfile = partnerRow.partnerProfileOCPI!;
    const tenantOwner = partnerRow.tenant! as TenantDto;
    let currentOffset = offset;
    let hasMore = true;
    let processed = 0;
    let pushSucceeded = 0;
    let pushFailed = 0;
    let skippedInvalid = 0;
    const failures: PushFailure[] = [];
    while (hasMore) {
      const result = await this.ocpiGraphqlClient.request<
        GetAuthorizationsPaginatedQueryResult,
        GetAuthorizationsPaginatedQueryVariables
      >(GET_AUTHORIZATIONS_PAGINATED, { limit, offset: currentOffset, where });

      const batch = result.Authorizations ?? [];
      if (batch.length === 0) {
        break;
      }
      for (const auth of batch) {
        processed++;
        let tokenDto: TokenDTO | undefined;
        try {
          tokenDto = TokensMapper.toDtoSender(
            auth as AuthorizationDto,
            tenantOwner,
          );
          // only reachable with includeOcpiDisabled: re-send the invalidation
          if (auth.disableOCPI === true) {
            tokenDto.valid = false;
          }
          const path = `/${tokenDto.country_code}/${tokenDto.party_id}/${encodeURIComponent(tokenDto.uid)}`;
          const pushResult = await this.tokensClientApi.request(
            ourCountryCode,
            ourPartyId,
            partnerCountryCode,
            partnerPartyId,
            HttpMethod.Put,
            OcpiEmptyResponseSchema,
            partnerProfile,
            true,
            url,
            tokenDto,
            undefined,
            undefined,
            path,
            partnerRow.awsSecretCertificateArn,
          );
          if (
            pushResult?.status_code !==
            OcpiResponseStatusCode.GenericSuccessCode
          ) {
            pushFailed++;
            failures.push({
              authId: String(auth.id),
              uid: tokenDto?.uid,
              statusCode: pushResult?.status_code,
              statusMessage: pushResult?.status_message,
              reason:
                pushResult?.status_message ??
                `OCPI status_code ${pushResult?.status_code}`,
            });
          } else {
            pushSucceeded++;
          }
        } catch (err) {
          if (String(err).includes('Issuer not found')) {
            skippedInvalid++;
          } else {
            pushFailed++;
            const { statusCode, statusMessage, reason } =
              extractFailureReason(err);
            failures.push({
              authId: String(auth.id),
              uid: tokenDto?.uid,
              statusCode,
              statusMessage,
              reason,
            });
            this.logger.error(
              `pushPartnerTokens failed for auth ${auth.id}`,
              err,
            );
          }
        }
      }
      currentOffset += batch.length;
      hasMore = batch.length === limit;
    }

    return {
      module: 'tokens',
      processed: processed,
      pushSucceeded,
      pushFailed,
      skippedInvalid,
      failures,
    };
  }
}
