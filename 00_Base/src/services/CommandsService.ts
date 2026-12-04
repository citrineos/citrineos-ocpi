// SPDX-FileCopyrightText: 2025 Contributors to the CitrineOS Project
//
// SPDX-License-Identifier: Apache-2.0

import { Inject, Service } from 'typedi';
import type { CancelReservation } from '../model/CancelReservation.js';
import type { ReserveNow } from '../model/ReserveNow.js';
import type { StartSession } from '../model/StartSession.js';
import type { StopSession } from '../model/StopSession.js';
import type { UnlockConnector } from '../model/UnlockConnector.js';
import { CommandType } from '../model/CommandType.js';
import type { OcpiCommandResponse } from '../model/CommandResponse.js';
import { CommandResponseType } from '../model/CommandResponse.js';
// import { CommandExecutor } from '../util/CommandExecutor.js';
import { AuthMethod } from '../model/AuthMethod.js';
import { ResponseGenerator } from '../util/response.generator.js';
import { CommandExecutor } from '../util/CommandExecutor.js';
import type {
  GetChargingStationByIdQueryResult,
  GetChargingStationByIdQueryVariables,
  GetTransactionByIdQueryResult,
  GetTransactionByIdQueryVariables,
} from '../graphql/index.js';
import {
  GET_CHARGING_STATION_BY_ID_QUERY,
  GET_TRANSACTION_BY_ID_QUERY,
  OcpiGraphqlClient,
} from '../graphql/index.js';
import type { ILogObj } from 'tslog';
import { Logger } from 'tslog';
import type { OcpiConfig } from '../config/ocpi.types.js';
import { OcpiConfigToken } from '../config/ocpi.types.js';
import type {
  ChargingStationDto,
  ConnectorDto,
  TenantPartnerDto,
  RoamingPartnerDto,
} from '@zetra/citrineos-base';
import { EXTRACT_EVSE_ID, EXTRACT_STATION_ID } from '../model/DTO/EvseDTO.js';
import { OWN_LOCATION_OCPI_ID } from '../model/DTO/LocationDTO.js';
import { ChargingStationMapper } from '../mapper/ChargingStationMapper.js';
import { EvseMapper } from '../mapper/LocationMapper.js';
import { EvseStatus } from '../model/EvseStatus.js';
import type { OcpiHeaders } from '../model/OcpiHeaders.js';
import { TokensService } from './TokensService.js';
import { WhitelistType } from '../model/WhitelistType.js';
import { getTokenOwnerFromAuthorization } from '../util/helpers.js';
import { OcpiObjectIdType, parseOcpiObjectId } from '../util/OcpiObjectId.js';

@Service()
export class CommandsService {
  @Inject()
  protected logger!: Logger<ILogObj>;

  @Inject()
  protected ocpiGraphqlClient!: OcpiGraphqlClient;

  @Inject()
  protected commandExecutor!: CommandExecutor;

  @Inject(OcpiConfigToken) readonly config!: OcpiConfig;

  @Inject()
  protected tokensService!: TokensService;

  public async postCommand(
    commandType: CommandType,
    payload:
      | CancelReservation
      | ReserveNow
      | StartSession
      | StopSession
      | UnlockConnector,
    tenantPartner: TenantPartnerDto,
    roamingPartner: RoamingPartnerDto,
    ocpiHeaders: OcpiHeaders,
  ): Promise<OcpiCommandResponse> {
    switch (commandType) {
      case CommandType.CANCEL_RESERVATION:
        return this.handleCancelReservation(
          payload as CancelReservation,
          tenantPartner,
        );
      case CommandType.RESERVE_NOW:
        return this.handleReserveNow(payload as ReserveNow, tenantPartner);
      case CommandType.START_SESSION:
        return this.handleStartSession(
          payload as StartSession,
          tenantPartner,
          roamingPartner,
          ocpiHeaders,
        );
      case CommandType.STOP_SESSION:
        return this.handleStopSession(
          payload as StopSession,
          tenantPartner,
          roamingPartner,
          ocpiHeaders,
        );
      case CommandType.UNLOCK_CONNECTOR:
        return this.handleUnlockConnector(
          payload as UnlockConnector,
          tenantPartner,
          ocpiHeaders,
        );
      default:
        return ResponseGenerator.buildGenericClientErrorResponse(
          {
            result: CommandResponseType.NOT_SUPPORTED,
            timeout: this.config.commands.timeout,
          },
          'Unknown command type: ' + commandType,
          undefined,
        );
    }
  }

  private async handleCancelReservation(
    _cancelReservation: CancelReservation,
    _tenantPartner: TenantPartnerDto,
  ): Promise<OcpiCommandResponse> {
    return ResponseGenerator.buildGenericSuccessResponse({
      result: CommandResponseType.NOT_SUPPORTED,
      timeout: this.config.commands.timeout,
    });
  }

  private isPublishedLocationOf(
    station: GetChargingStationByIdQueryResult['ChargingStations'][number],
    locationId: string,
  ): boolean {
    if (station.locationId == null) return false;
    return (
      OWN_LOCATION_OCPI_ID({
        id: station.locationId,
        ocpiId: station.location?.ocpiId,
      }) === locationId
    );
  }

  private async handleReserveNow(
    _reserveNow: ReserveNow,
    _tenantPartner: TenantPartnerDto,
  ): Promise<OcpiCommandResponse> {
    return ResponseGenerator.buildGenericSuccessResponse({
      result: CommandResponseType.NOT_SUPPORTED,
      timeout: this.config.commands.timeout,
    });
  }

  private async handleStartSession(
    startSession: StartSession,
    tenantPartner: TenantPartnerDto,
    roamingPartner: RoamingPartnerDto,
    ocpiHeaders: OcpiHeaders,
  ): Promise<OcpiCommandResponse> {
    if (!startSession.evse_uid) {
      this.logger.error('EVSE UID is required for StartSession command');
      return ResponseGenerator.buildInvalidOrMissingParametersResponse(
        {
          result: CommandResponseType.REJECTED,
          timeout: this.config.commands.timeout,
        },
        'EVSE UID required by this CPO',
      );
    }
    if (
      (!roamingPartner &&
        (tenantPartner.countryCode !== startSession.token.country_code ||
          tenantPartner.partyId !== startSession.token.party_id)) ||
      (roamingPartner &&
        (roamingPartner.countryCode !== startSession.token.country_code ||
          roamingPartner.partyId !== startSession.token.party_id))
    ) {
      this.logger.error('Token information does not match credentials');
      return ResponseGenerator.buildInvalidOrMissingParametersResponse(
        {
          result: CommandResponseType.REJECTED,
          timeout: this.config.commands.timeout,
        },
        'Token information does not match credentials',
      );
    }
    const chargingStationResponse = await this.ocpiGraphqlClient.request<
      GetChargingStationByIdQueryResult,
      GetChargingStationByIdQueryVariables
    >(GET_CHARGING_STATION_BY_ID_QUERY, {
      id: EXTRACT_STATION_ID(startSession.evse_uid!),
    });
    const stationContext = ChargingStationMapper.fromGetByIdQueryRowWithContext(
      chargingStationResponse.ChargingStations[0],
    );
    if (
      !stationContext ||
      !this.isPublishedLocationOf(
        chargingStationResponse.ChargingStations[0],
        startSession.location_id,
      )
    ) {
      this.logger.error('Charging station not found for evse_uid', {
        evseUid: startSession.evse_uid,
      });
      return ResponseGenerator.buildGenericSuccessResponse(
        {
          result: CommandResponseType.REJECTED,
          timeout: this.config.commands.timeout,
        },
        'Unknown charging station',
      );
    }
    const { station: chargingStation, activeTransactionConnectorIds } =
      stationContext;
    if (!chargingStation.isOnline) {
      this.logger.error('Charging station is offline', {
        stationId: chargingStation.id,
      });
      return ResponseGenerator.buildGenericSuccessResponse(
        {
          result: CommandResponseType.REJECTED,
          timeout: this.config.commands.timeout,
        },
        'Charging station is offline',
      );
    }
    if (
      startSession.connector_id &&
      !Array.from(chargingStation.connectors || []).some(
        (value) => value.id?.toString() === startSession.connector_id,
      )
    ) {
      this.logger.error('Connector not found for StartSession command', {
        stationId: chargingStation.id,
        connectorId: startSession.connector_id,
      });
      return ResponseGenerator.buildGenericSuccessResponse(
        {
          result: CommandResponseType.REJECTED,
          timeout: this.config.commands.timeout,
        },
        'Unknown connector',
      );
    }
    const evseAvailability = this.getEvseAvailabilityForStartSession(
      chargingStation,
      startSession.evse_uid,
      startSession.connector_id,
      activeTransactionConnectorIds,
    );
    if (!evseAvailability.available) {
      this.logger.warn('EVSE is not available for StartSession command', {
        evseUid: startSession.evse_uid,
        connectorId: startSession.connector_id,
        status: evseAvailability.status,
      });
      return ResponseGenerator.buildGenericSuccessResponse(
        {
          result: CommandResponseType.REJECTED,
          timeout: this.config.commands.timeout,
        },
        `EVSE is not available (${evseAvailability.status})`,
      );
    }
    const tenantId = tenantPartner.tenant?.id;
    const tenantPartnerId = tenantPartner.id;
    if (tenantId && tenantPartnerId) {
      await this.tokensService.persistRoamingAuthorization(
        { ...startSession.token, whitelist: WhitelistType.NEVER },
        tenantId,
        tenantPartnerId,
        roamingPartner?.id,
        {
          cacheExpiryDateTime: new Date(
            Date.now() + this.config.commands.timeout * 1000,
          ),
          ocpiAuthMethod: AuthMethod.COMMAND,
          ocpiAuthReference: startSession.authorization_reference ?? undefined,
        },
      );
    }
    this.commandExecutor
      .executeStartSession(
        startSession,
        tenantPartner,
        chargingStation,
        ocpiHeaders,
      )
      .catch((error) => {
        this.logger.error('Failed to execute StartSession command', error);
      });

    return ResponseGenerator.buildGenericSuccessResponse({
      result: CommandResponseType.ACCEPTED,
      timeout: this.config.commands.timeout,
    });
  }

  private async handleStopSession(
    stopSession: StopSession,
    tenantPartner: TenantPartnerDto,
    roamingPartner: RoamingPartnerDto | null | undefined,
    ocpiHeaders: OcpiHeaders,
  ): Promise<OcpiCommandResponse> {
    const transaction = await this.findTransactionForSessionId(
      stopSession.session_id,
      tenantPartner,
    );
    if (!transaction?.transactionId) {
      this.logger.error('Unknown session', {
        sessionId: stopSession.session_id,
      });
      return this.buildSessionNotFoundResponse();
    }
    const sessionTokenOwner = getTokenOwnerFromAuthorization(
      transaction.authorization ?? {},
    );
    const requestingPartner = roamingPartner ?? tenantPartner;
    // Another partner's session gets the same answer as an unknown id: session ids are
    // sequential, so a distinct answer would tell a prober which sessions are roaming or app.
    if (!sessionTokenOwner) {
      // No partner token: not started through OCPI (e.g. our own app's remote starts)
      this.logger.error(
        'Session authorization is not linked to a tenant partner',
        { transactionId: transaction.transactionId },
      );
      return this.buildSessionNotFoundResponse();
    }
    if (
      requestingPartner.countryCode !== sessionTokenOwner.countryCode ||
      requestingPartner.partyId !== sessionTokenOwner.partyId
    ) {
      this.logger.error('Token information does not match credentials', {
        transactionId: transaction.transactionId,
      });
      return this.buildSessionNotFoundResponse();
    }
    if (!transaction.isActive) {
      this.logger.error('Stop session transaction is not active', {
        transactionId: transaction.id,
      });
      return ResponseGenerator.buildGenericSuccessResponse(
        {
          result: CommandResponseType.REJECTED,
          timeout: this.config.commands.timeout,
        },
        'Session is already stopped',
      );
    }
    const chargingStation = ChargingStationMapper.fromTransactionQueryRow(
      transaction.chargingStation,
    );
    if (!chargingStation) {
      this.logger.error('Charging station not found for transaction', {
        transactionId: transaction.transactionId,
      });
      return ResponseGenerator.buildGenericSuccessResponse(
        {
          result: CommandResponseType.REJECTED,
          timeout: this.config.commands.timeout,
        },
        'Unknown charging station',
      );
    }
    this.commandExecutor
      .executeStopSession(
        stopSession,
        transaction.transactionId,
        tenantPartner,
        chargingStation,
        ocpiHeaders,
      )
      .catch((error) => {
        this.logger.error('Failed to execute StopSession command', error);
      });
    return ResponseGenerator.buildGenericSuccessResponse({
      result: CommandResponseType.ACCEPTED,
      timeout: this.config.commands.timeout,
    });
  }

  private buildSessionNotFoundResponse(): OcpiCommandResponse {
    return ResponseGenerator.buildGenericSuccessResponse(
      {
        result: CommandResponseType.UNKNOWN_SESSION,
        timeout: this.config.commands.timeout,
      },
      'Session not found',
    );
  }

  /**
   * Our session ids are {tenant country}*{tenant party}*R{Transactions.id} (see
   * util/OcpiObjectId.ts). An id of another format or of another tenant is unknown.
   */
  private async findTransactionForSessionId(
    sessionId: string,
    tenantPartner: TenantPartnerDto,
  ): Promise<
    GetTransactionByIdQueryResult['Transactions'][number] | undefined
  > {
    const parsed = parseOcpiObjectId(sessionId, OcpiObjectIdType.SESSION);
    const tenant = tenantPartner.tenant;
    if (
      !parsed ||
      tenant?.id == null ||
      parsed.countryCode !== tenant.countryCode?.toUpperCase() ||
      parsed.partyId !== tenant.partyId?.toUpperCase()
    ) {
      return undefined;
    }
    const response = await this.ocpiGraphqlClient.request<
      GetTransactionByIdQueryResult,
      GetTransactionByIdQueryVariables
    >(GET_TRANSACTION_BY_ID_QUERY, {
      id: parsed.number,
      tenantId: tenant.id,
    });
    return response.Transactions[0];
  }

  private async handleUnlockConnector(
    unlockConnector: UnlockConnector,
    tenantPartner: TenantPartnerDto,
    ocpiHeaders: OcpiHeaders,
  ): Promise<OcpiCommandResponse> {
    const chargingStationResponse = await this.ocpiGraphqlClient.request<
      GetChargingStationByIdQueryResult,
      GetChargingStationByIdQueryVariables
    >(GET_CHARGING_STATION_BY_ID_QUERY, {
      id: EXTRACT_STATION_ID(unlockConnector.evse_uid!),
    });
    const chargingStation = ChargingStationMapper.fromGetByIdQueryRow(
      chargingStationResponse.ChargingStations[0],
    );
    if (
      !chargingStation ||
      !this.isPublishedLocationOf(
        chargingStationResponse.ChargingStations[0],
        unlockConnector.location_id,
      )
    ) {
      this.logger.error('Charging station not found for evse_uid', {
        evseUid: unlockConnector.evse_uid,
      });
      return ResponseGenerator.buildInvalidOrMissingParametersResponse(
        {
          result: CommandResponseType.REJECTED,
          timeout: this.config.commands.timeout,
        },
        'Unknown charging station',
      );
    }
    if (!chargingStation.isOnline) {
      this.logger.error('Charging station is offline', {
        stationId: chargingStation.id,
      });
      return ResponseGenerator.buildInvalidOrMissingParametersResponse(
        {
          result: CommandResponseType.REJECTED,
          timeout: this.config.commands.timeout,
        },
        'Charging station is offline',
      );
    }
    if (
      unlockConnector.connector_id &&
      !Array.from(chargingStation.connectors || []).some(
        (value) => value.id?.toString() === unlockConnector.connector_id,
      )
    ) {
      this.logger.error('Connector not found for UnlockConnector command', {
        stationId: chargingStation.id,
        connectorId: unlockConnector.connector_id,
      });
      return ResponseGenerator.buildInvalidOrMissingParametersResponse(
        {
          result: CommandResponseType.REJECTED,
          timeout: this.config.commands.timeout,
        },
        'Unknown connector',
      );
    }
    this.commandExecutor
      .executeUnlockConnector(
        unlockConnector,
        tenantPartner,
        chargingStation,
        ocpiHeaders,
      )
      .catch((error) => {
        this.logger.error('Failed to execute UnlockConnector command', error);
      });
    return ResponseGenerator.buildGenericSuccessResponse({
      result: CommandResponseType.ACCEPTED,
      timeout: this.config.commands.timeout,
    });
  }

  private getEvseAvailabilityForStartSession(
    chargingStation: ChargingStationDto,
    evseUid: string,
    connectorId?: string | null,
    activeTransactionConnectorIds?: ReadonlySet<number>,
  ): { available: boolean; status: EvseStatus } {
    const evseTypeId = Number(EXTRACT_EVSE_ID(evseUid));
    const evse = Array.from(chargingStation.evses || []).find(
      (value) => value.evseTypeId === evseTypeId,
    );
    if (!evse) {
      return { available: false, status: EvseStatus.UNKNOWN };
    }
    if (evse.removed) {
      return { available: false, status: EvseStatus.REMOVED };
    }

    let connectors: ConnectorDto[] = Array.from(
      chargingStation.connectors || [],
    ).filter((value) => value.evseId === evse.id);
    if (connectorId) {
      connectors = connectors.filter(
        (value) => value.id?.toString() === connectorId,
      );
    }

    const status = EvseMapper.mapEvseStatusFromConnectors(
      connectors,
      activeTransactionConnectorIds,
    );
    return {
      available: status === EvseStatus.AVAILABLE,
      status,
    };
  }
}
